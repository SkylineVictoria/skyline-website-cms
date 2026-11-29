-- TESTING delete: drop the helper temp tables first so the function can run twice in one transaction.
do $$
declare d text;
begin
 d := pg_get_functiondef('public.hard_delete_run(text, text, text, boolean)'::regprocedure);
 if position(' create temporary table hd_rows' in d) = 0 then raise exception 'anchor not found'; end if;
 d := replace(d, ' create temporary table hd_rows', ' drop table if exists hd_rows; drop table if exists hd_nulls; create temporary table hd_rows');
 execute d;
end $$;
