-- UNIQUE-BATCH-NAMES (owner, 2026-12-02: "a catch-up batch must have a unique name").
-- A new catch-up batch whose name another live batch already has gets " 2", " 3"... (catch_up_batch_create, used by + Batch, catch_up_place and
-- catch_up_consolidate); batch_rename refuses a name another live batch has. Existing names are not changed.
create or replace function public.batch_unique_name(p_name text, p_except uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_base text := left(btrim(coalesce(p_name, '')), 110); v_name text; v_n integer := 1;
begin
 if v_base = '' then return null; end if;
 v_name := v_base;
 while exists (select 1 from public.intake_batches b where b.archived_at is null and lower(btrim(b.name)) = lower(v_name) and b.id is distinct from p_except) loop
  v_n := v_n + 1; v_name := v_base || ' ' || v_n;
 end loop;
 return v_name;
end $$;
revoke all on function public.batch_unique_name(text, uuid) from public, anon, authenticated;

do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.catch_up_batch_create(uuid,text)'::regprocedure);
 a := E' if g.id is null then raise exception ''Intake not found.'' using errcode = ''P0002''; end if;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_create anchor: %', n; end if;
 d := replace(d, a, a || E'\n p_name := public.batch_unique_name(p_name); -- UNIQUE-BATCH-NAMES');
 execute d;

 d := pg_get_functiondef('public.batch_rename(uuid,text)'::regprocedure);
 a := E' perform set_config(''lms.master_sync'', ''on'', true);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'batch_rename anchor: %', n; end if;
 d := replace(d, a, $r$ if exists (select 1 from public.intake_batches x where x.archived_at is null and x.id <> b.id and lower(btrim(x.name)) = lower(v_name)) then -- UNIQUE-BATCH-NAMES
  raise exception 'Another batch is already called "%": choose another name.', v_name using errcode = '23505';
 end if;
$r$ || a);
 execute d;
end $p$;
