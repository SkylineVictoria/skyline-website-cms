-- TESTING delete, second version: the database role cannot switch off foreign key checks, so the collected rows are deleted in rounds (tables whose rows are
-- still referenced wait for the next round) with USER triggers disabled on the tables involved (history guards must not block a deliberate test clean-up;
-- the change is part of the transaction). If a round makes no progress, everything is rolled back and nothing is deleted.
create or replace function public.hard_delete_run(p_kind text, p_root text, p_confirm text, p_dry boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_tbl regclass; v_rid tid; v_counts jsonb; t record; v_left integer; v_prev integer := -1; v_round integer := 0; v_done boolean;
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an administrator can delete students and courses.' using errcode = '42501'; end if;
 if not public.rule_bool('testing.allow_delete_students_courses', false) then raise exception 'Deleting students and courses is switched off in Business Rules (Testing).' using errcode = '42501'; end if;
 if not p_dry and p_confirm is distinct from 'DELETE' then raise exception 'Type DELETE to confirm.' using errcode = '22023'; end if;
 if p_kind = 'student' then v_tbl := 'public.enrollment_students'::regclass;
 elsif p_kind = 'course' then v_tbl := 'public.cms_courses'::regclass;
 else raise exception 'Unknown kind.' using errcode = '22023'; end if;
 execute format('select ctid from %s where id::text = $1', v_tbl) into v_rid using p_root;
 if v_rid is null then raise exception 'Not found.' using errcode = 'P0002'; end if;
 drop table if exists hd_rows; drop table if exists hd_nulls;
 create temporary table hd_rows (tbl regclass not null, rid tid not null, unique (tbl, rid)) on commit drop;
 create temporary table hd_nulls (tbl regclass not null, rid tid not null, cols text not null) on commit drop;
 perform public.hard_delete_walk(v_tbl, array[v_rid]);
 select jsonb_object_agg(tbl::text, n) into v_counts from (select tbl, count(*) n from hd_rows group by tbl) s;
 if p_dry then return jsonb_build_object('dryRun', true, 'counts', v_counts); end if;
 for t in select distinct tbl from hd_rows union select distinct tbl from hd_nulls loop
  execute format('alter table %s disable trigger user', t.tbl);
 end loop;
 loop
  v_round := v_round + 1; v_done := true;
  for t in select tbl, array_agg(rid) as rids from hd_rows group by tbl loop
   begin
    execute format('delete from %s where ctid = any($1)', t.tbl) using t.rids;
    delete from hd_rows where hd_rows.tbl = t.tbl;
   exception when foreign_key_violation then v_done := false;
   end;
  end loop;
  exit when v_done;
  select count(*) into v_left from hd_rows;
  if v_left = v_prev or v_round > 60 then raise exception 'The delete could not be ordered safely; nothing was deleted.' using errcode = '23503'; end if;
  v_prev := v_left;
 end loop;
 for t in select tbl, cols, array_agg(rid) as rids from hd_nulls group by tbl, cols loop
  execute format('update %s set (%s) = (select %s) where ctid = any($1)', t.tbl, t.cols, (select string_agg('null', ',') from unnest(string_to_array(t.cols, ',')))) using t.rids;
 end loop;
 for t in select distinct tbl from (select tbl from hd_nulls union select (jsonb_object_keys(v_counts))::regclass) x loop
  execute format('alter table %s enable trigger user', t.tbl);
 end loop;
 insert into public.hard_delete_log(kind, root_id, counts) values (p_kind, p_root, v_counts);
 return jsonb_build_object('dryRun', false, 'counts', v_counts);
end $$;
revoke all on function public.hard_delete_run(text, text, text, boolean) from public, anon, authenticated;
