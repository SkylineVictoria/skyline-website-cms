-- INTAKE-BATCH-NAMES (owner, 2026-12-01: "the intake name is coming as the batch name"). An intake's batches were named after the intake
-- ("BSB80120 COE intake", "… · Prerequisite", "… · Catch-up"). Now they are "<code> CoE batch" / "<code> VoE batch", "<code> CoE Prerequisite
-- batch" and "<code> CoE Catch-up batch": intake_onboard names them so, and the batches that still carry the default names are renamed
-- (a name staff changed is kept; the unit rows and classes are not touched).

create or replace function public.intake_batch_label(p_code text, p_calendar text, p_type text) returns text
language sql immutable set search_path = public as $$
 select left(coalesce(p_code, '') || ' ' || case p_calendar when 'voe' then 'VoE' else 'CoE' end
   || case p_type when 'prerequisite' then ' Prerequisite batch' when 'catch_up' then ' Catch-up batch' else ' batch' end, 120)
$$;
grant execute on function public.intake_batch_label(text, text, text) to authenticated;

do $p$
declare d text;
  a text := $a$  v_out := v_out || jsonb_build_array(r || jsonb_build_object('calendar', cal, 'setupBatchesRemoved', v_removed, 'prerequisite', v_fill));$a$;
begin
 d := pg_get_functiondef('public.intake_onboard(text)'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'intake_onboard: anchor not found once'; end if;
 d := replace(d, a, $b$  -- INTAKE-BATCH-NAMES: the batches are named for what they are, not after the intake.
  update public.intake_batches x set name = public.intake_batch_label(v_code, cal, x.cohort_type)
   where x.group_id = (r->>'groupId')::uuid and x.archived_at is null;
$b$ || a);
 execute d;
end $p$;

update public.intake_batches x set name = public.intake_batch_label(c.code, g.calendar, x.cohort_type)
from public.cohort_groups g join public.cms_courses c on c.id = g.course_id
where x.group_id = g.id and x.archived_at is null and g.archived_at is null
  and x.name in (g.name, g.name || ' · Prerequisite', g.name || ' · Catch-up');
