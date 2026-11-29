-- TESTING delete: the set-null step assigns each column separately (a row-value assignment failed on uuid columns).
do $$
declare d text; old_s text; new_s text;
begin
 d := pg_get_functiondef('public.hard_delete_run(text, text, text, boolean)'::regprocedure);
 old_s := 'execute format(''update %s set (%s) = (select %s) where ctid = any($1)'', t.tbl, t.cols, (select string_agg(''null'', '','') from unnest(string_to_array(t.cols, '',''))))';
 new_s := 'execute format(''update %s set %s where ctid = any($1)'', t.tbl, (select string_agg(c || '' = null'', '', '') from unnest(string_to_array(t.cols, '','')) c))';
 if position(old_s in d) = 0 then raise exception 'anchor not found'; end if;
 d := replace(d, old_s, new_s);
 execute d;
end $$;
