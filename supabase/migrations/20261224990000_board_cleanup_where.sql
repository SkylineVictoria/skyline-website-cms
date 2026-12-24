-- BOARD-CLEANUP-WHERE (owner 2026-12-24: "fix the board cleanup migration"): board_cleanup_tick (20261224890000) saved its last run with
-- "update public.board_settings set last_cleanup = v_counts" and no WHERE. It runs as the system tick (no API guard), so it worked, but the
-- rule that no function updates without WHERE (continuous_enrolment SAFE-DELETES) failed on it. The same statement now says which rows it
-- means: every organisation's settings row, as before. Nothing else changes; no data is changed by this migration.
-- Rollback (manual): re-create the function from 20261224890000.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $p$
declare d text; n int;
  a constant text := 'update public.board_settings set last_cleanup = v_counts;';
begin
  d := pg_get_functiondef('public.board_cleanup_tick()'::regprocedure);
  if position('set last_cleanup = v_counts where id is not null;' in d) = 0 then
    n := (length(d) - length(replace(d, a, ''))) / length(a);
    if n <> 1 then raise exception 'BOARD-CLEANUP-WHERE anchor found % times', n; end if;
    -- rule-policy: technical board-cleanup-where 2026-12-24 owner (BOARD-CLEANUP-WHERE): the clean-up records its last run on every settings row; no configurable value.
    execute replace(d, a, 'update public.board_settings set last_cleanup = v_counts where id is not null;');
  end if;
end $p$;
