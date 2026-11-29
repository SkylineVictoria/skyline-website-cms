-- TESTING (owner, 2026-11-29): an administrator can delete a student or a course together with everything linked to it, for testing. The walker follows every
-- foreign key (single and multi column) from the root row, collects the linked rows (ctids), then deletes them in one transaction with user triggers
-- and foreign key checks off (session_replication_role = replica), so history guards (no-delete triggers) do not block a deliberate test clean-up.
-- References that are set-null in the schema are set to null. Controls: admin only, typed confirmation (DELETE), a dry run that only counts, the
-- Business Rule testing.allow_delete_students_courses (turn it off before go-live), and a log of what was removed (ids and counts, no personal data).
-- Not removed: files in Storage and links that have no foreign key.
select public.business_rule_add_setting('testing.allow_delete_students_courses', 'Allow administrators to delete students and courses (testing)', 'Testing', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'For testing only. When on, an administrator can permanently delete a student or a course and everything linked to it. Turn this off before the system goes live; deletion is never reversible.');

create table public.hard_delete_log (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('student', 'course')),
 root_id text not null,
 counts jsonb not null,
 deleted_by uuid default auth.uid(),
 deleted_at timestamptz not null default now()
);
alter table public.hard_delete_log enable row level security;
revoke all on table public.hard_delete_log from anon, authenticated;
grant select on table public.hard_delete_log to authenticated;
create policy hard_delete_log_admin_read on public.hard_delete_log for select to authenticated using (coalesce(public.cms_is_admin(), false));

create function public.hard_delete_walk(p_tbl regclass, p_rids tid[]) returns void
language plpgsql security definer set search_path = public as $$
declare f record; v_new tid[];
begin
 insert into hd_rows(tbl, rid) select p_tbl, r from unnest(p_rids) r on conflict do nothing;
 for f in
  select c.conrelid::regclass as child, c.confdeltype as act,
   (select string_agg(quote_ident(a.attname), ',' order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as ccols,
   (select string_agg(quote_ident(a.attname), ',' order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as pcols
  from pg_constraint c where c.contype = 'f' and c.confrelid = p_tbl and c.connamespace = 'public'::regnamespace
 loop
  if f.act in ('n', 'd') then
   execute format('insert into hd_nulls select %L::regclass, ch.ctid, %L from %s ch where (%s) in (select %s from %s where ctid = any($1))', f.child, f.ccols, f.child, f.ccols, f.pcols, p_tbl) using p_rids;
  else
   execute format('select coalesce(array_agg(ch.ctid), ''{}''::tid[]) from %s ch where (%s) in (select %s from %s where ctid = any($1)) and not exists (select 1 from hd_rows h where h.tbl = %L::regclass and h.rid = ch.ctid)',
    f.child, f.ccols, f.pcols, p_tbl, f.child) into v_new using p_rids;
   if coalesce(array_length(v_new, 1), 0) > 0 then perform public.hard_delete_walk(f.child, v_new); end if;
  end if;
 end loop;
end $$;
revoke all on function public.hard_delete_walk(regclass, tid[]) from public, anon, authenticated;

create function public.hard_delete_run(p_kind text, p_root text, p_confirm text, p_dry boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_tbl regclass; v_key text; v_rid tid; v_counts jsonb; t record;
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an administrator can delete students and courses.' using errcode = '42501'; end if;
 if not public.rule_bool('testing.allow_delete_students_courses', false) then raise exception 'Deleting students and courses is switched off in Business Rules (Testing).' using errcode = '42501'; end if;
 if not p_dry and p_confirm is distinct from 'DELETE' then raise exception 'Type DELETE to confirm.' using errcode = '22023'; end if;
 if p_kind = 'student' then v_tbl := 'public.enrollment_students'::regclass; v_key := 'id';
 elsif p_kind = 'course' then v_tbl := 'public.cms_courses'::regclass; v_key := 'id';
 else raise exception 'Unknown kind.' using errcode = '22023'; end if;
 execute format('select ctid from %s where %I::text = $1', v_tbl, v_key) into v_rid using p_root;
 if v_rid is null then raise exception 'Not found.' using errcode = 'P0002'; end if;
 create temporary table hd_rows (tbl regclass not null, rid tid not null, unique (tbl, rid)) on commit drop;
 create temporary table hd_nulls (tbl regclass not null, rid tid not null, cols text not null) on commit drop;
 perform public.hard_delete_walk(v_tbl, array[v_rid]);
 select jsonb_object_agg(tbl::text, n) into v_counts from (select tbl, count(*) n from hd_rows group by tbl) s;
 if p_dry then return jsonb_build_object('dryRun', true, 'counts', v_counts); end if;
 perform set_config('session_replication_role', 'replica', true);
 for t in select tbl, array_agg(rid) as rids from hd_rows group by tbl loop
  execute format('delete from %s where ctid = any($1)', t.tbl) using t.rids;
 end loop;
 for t in select tbl, cols, array_agg(rid) as rids from hd_nulls group by tbl, cols loop
  execute format('update %s set (%s) = (select %s) where ctid = any($1)', t.tbl, t.cols, (select string_agg('null', ',') from unnest(string_to_array(t.cols, ',')))) using t.rids;
 end loop;
 perform set_config('session_replication_role', 'origin', true);
 insert into public.hard_delete_log(kind, root_id, counts) values (p_kind, p_root, v_counts);
 return jsonb_build_object('dryRun', false, 'counts', v_counts);
end $$;
revoke all on function public.hard_delete_run(text, text, text, boolean) from public, anon, authenticated;

create function public.admin_delete_student(p_student uuid, p_confirm text default null, p_dry boolean default false) returns jsonb
language sql security definer set search_path = public as $$ select public.hard_delete_run('student', p_student::text, p_confirm, p_dry) $$;
create function public.admin_delete_course(p_course text, p_confirm text default null, p_dry boolean default false) returns jsonb
language sql security definer set search_path = public as $$ select public.hard_delete_run('course', p_course, p_confirm, p_dry) $$;
revoke all on function public.admin_delete_student(uuid, text, boolean), public.admin_delete_course(text, text, boolean) from public, anon;
grant execute on function public.admin_delete_student(uuid, text, boolean), public.admin_delete_course(text, text, boolean) to authenticated;
