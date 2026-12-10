-- CATCH-UP-REUSE (owner, 2026-12-01: "there was already a catch-up batch, so no need to create a new one: use the current one; next time another
-- student can be given a new one, but an empty one must be filled first").
-- catch_up_batch_create (used by + catch-up batch, catch_up_place and catch_up_consolidate) now uses the intake's empty catch-up batch (no units,
-- nobody in it, active) when there is one, renamed for its new use, instead of making another. Tidy: an empty catch-up batch beside another
-- catch-up batch of the same intake that already has units (BSB80120 CoE today) is removed, its never-used classes with it.

do $p$
declare d text;
  a text := $a$ v_n := (select count(*) from public.intake_batches where group_id = g.id and cohort_type = 'catch_up') + 1;$a$;
begin
 d := pg_get_functiondef('public.catch_up_batch_create(uuid, text)'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'catch_up_batch_create: anchor not found once'; end if;
 d := replace(d, a, $b$ -- CATCH-UP-REUSE: an empty catch-up batch of the intake is filled first.
 select k.id into v_id from public.intake_batches k
  where k.group_id = g.id and k.cohort_type = 'catch_up' and k.archived_at is null and k.is_active
    and not exists (select 1 from public.intake_batch_units u where u.batch_id = k.id and u.status <> 'cancelled')
    and not exists (select 1 from public.batch_students s where s.batch_id = k.id and s.archived_at is null)
  order by k.created_at limit 1;
 if v_id is not null then
  if nullif(btrim(coalesce(p_name, '')), '') is not null then update public.intake_batches set name = left(btrim(p_name), 120) where id = v_id; end if;
  perform public.lms_audit('catch_up_batch_reused', 'cohort_group', g.id::text, null, null, jsonb_build_object('batch', v_id));
  return jsonb_build_object('batchId', v_id, 'code', (select code from public.intake_batches where id = v_id), 'name', (select name from public.intake_batches where id = v_id), 'reused', true);
 end if;
$b$ || a);
 execute d;
end $p$;

-- Tidy: an empty catch-up batch beside a catch-up batch with units in the same intake is removed (nobody in it; its classes were never used).
do $t$
declare b uuid;
begin
 perform set_config('lms.master_sync', 'on', true);
 for b in select k.id from public.intake_batches k
   where k.cohort_type = 'catch_up' and k.archived_at is null and k.group_id is not null
     and not exists (select 1 from public.intake_batch_units u where u.batch_id = k.id and u.status <> 'cancelled')
     and not exists (select 1 from public.batch_students s where s.batch_id = k.id and s.archived_at is null)
     and not exists (select 1 from public.lms_attendance_register a where a.batch_id = k.id)
     and exists (select 1 from public.intake_batches o where o.group_id = k.group_id and o.id <> k.id and o.cohort_type = 'catch_up' and o.archived_at is null
                  and exists (select 1 from public.intake_batch_units u where u.batch_id = o.id and u.status <> 'cancelled')) loop
  delete from public.class_sessions where batch_id = b;
  update public.intake_batch_units set status = 'cancelled' where batch_id = b and status <> 'cancelled';
  update public.intake_batches set archived_at = now() where id = b;
 end loop;
end $t$;
