-- MULTI-TENANT (owner 2026-12-31): applying a letterhead design replaces the organisation's own house letterhead and footer. The function looked for the
-- first organisation's names ("SLIT house letterhead"), so any other organisation could apply its first design and was refused every later one.
do $m$
declare f text := pg_get_functiondef('public.letterhead_apply(jsonb,text[])'::regprocedure); w text; a text; b text;
begin
 foreach w in array array['letterhead', 'footer'] loop
  a := 'lower(btrim(name)) = ''slit house ' || w || ''''; b := 'lower(btrim(name)) = lower(btrim(tenancy.words(''SLIT house ' || w || ''')))';
  if (length(f) - length(replace(f, a, ''))) / length(a) <> 1 then raise exception 'letterhead_apply: % is not where it was', w; end if;
  f := replace(f, a, b);
 end loop;
 execute f;
end $m$;
select tenancy.hand_over();
