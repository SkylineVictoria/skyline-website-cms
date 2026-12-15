-- PREREQ-CHAIN-DELETE (owner 2026-12-15): no delete path leaves a PreReq batch without its Regular batch.
--  * Deleting a Regular batch directly (DELETE on intake_batches) is refused at commit when its PreReq batch is still live and no other live
--    Regular batch follows it: delete the PreReq batch in the same step, or use Delete batch (cohort_delete archives an unused PreReq batch with it).
--  * Deleting a PreReq batch while a live Regular batch follows it is refused (the foreign key's ON DELETE SET NULL reaches the guard), with
--    the reason named.
--  * The guard reads the batch as it is at commit, so a step that deletes the whole chain (lms_intake_purge) passes.
-- AVETMISS: none (batch structure only; no NAT source column changes).

do $g$
declare d text; n text;
begin
 d := pg_get_functiondef('public.prereq_chain_guard()'::regprocedure);
 n := replace(d, $a$ if tg_table_name = 'intake_batches' then
  foreach v_b in array$a$, $a$ if tg_table_name = 'intake_batches' and tg_op = 'DELETE' then
  -- PREREQ-CHAIN-DELETE: a Regular batch deleted on its own would leave its PreReq batch alone
  -- rule-policy: technical prereq-chain-delete 2026-12-15 owner (PREREQ-CHAIN-DELETE): no delete leaves a PreReq batch without its Regular batch; no configurable value.
  if old.cohort_type = 'regular' and old.prereq_batch_id is not null and public.prereq_batch_problem(old.prereq_batch_id) is not null then
   raise exception '% cannot be deleted on its own: its PreReq batch % would be left without a Regular batch. Delete the PreReq batch with it, or use Delete batch (it removes an unused PreReq batch too).',
    coalesce(old.name, old.code), (select coalesce(x.name, x.code) from public.intake_batches x where x.id = old.prereq_batch_id) using errcode = '23514';
  end if;
  return null;
 end if;
 if tg_table_name = 'intake_batches' then
  -- PREREQ-CHAIN-DELETE: the batch as it is at commit (a batch deleted later in the same step is not checked)
  if not exists (select 1 from public.intake_batches x where x.id = new.id) then return null; end if;
  -- PREREQ-CHAIN-DELETE: the PreReq batch of a live Regular batch deleted (the foreign key cleared prereq_batch_id)
  if tg_op = 'UPDATE' and old.prereq_batch_id is not null and new.prereq_batch_id is null
     and not exists (select 1 from public.intake_batches x where x.id = old.prereq_batch_id)
     and exists (select 1 from public.intake_batches x where x.id = new.id and x.prereq_batch_id is null and x.archived_at is null and x.cohort_type = 'regular') then
   raise exception 'The PreReq batch of % cannot be deleted while % is live: delete or archive % first (a PreReq batch is never deleted from under its Regular batch).',
    coalesce(new.name, new.code), coalesce(new.name, new.code), coalesce(new.name, new.code) using errcode = '23514';
  end if;
  foreach v_b in array$a$);
 if n = d or n not like '%cannot be deleted on its own%' or n not like '%cannot be deleted while %% is live%' or n not like '%a batch deleted later in the same step%' then
  raise exception 'PREREQ-CHAIN-DELETE: prereq_chain_guard is not the expected version.';
 end if;
 execute n;
end $g$;

drop trigger if exists zz_prereq_chain_delete on public.intake_batches;
create constraint trigger zz_prereq_chain_delete after delete on public.intake_batches
  deferrable initially deferred for each row execute function public.prereq_chain_guard();
