-- ASM-DUE-DEFAULT-ONLY (owner 2026-12-17: "assessment date start with unit default end with unit but assessment can be extended";
-- "Don't attach assessment end date, follow master only for default value"; chosen: "Default only, never moves").
-- Not AVETMISS (assessment windows are not NAT data; the unit's own dates and outcome are unchanged). rules-register: ASM-DUE-DEFAULT-ONLY
-- Before: asm_qual_sync re-set every Qualification assignment's open / due / late-until dates whenever the unit's dates changed
-- (placement, batch week, unit row, master calendar), even after the assessment had opened.
-- Now: the dates are the default taken from the unit (placement -> unit row -> master calendar) while the assessment has not opened yet
-- and nothing was started (a not-yet-open assessment still takes a moved unit's dates, so the student never sees two windows). Once it
-- has opened (or an attempt exists) its open and due dates stay as they are: a later unit / master change leaves them; staff extend or
-- change them on the assessment (Admin / RTO Manager, reason kept: asm_qual_override). Late until stays due + the grace days in Settings.
-- The master-window trigger (intake_units_asm_windows) no longer moves Qualification assessments either (batch-era rows unchanged).
-- Undo: re-run 20261204250000's asm_qual_sync body.
begin;
do $$
declare v_def text; v_old text; v_n integer;
begin
  v_def := pg_get_functiondef('public.asm_qual_sync(uuid,uuid)'::regprocedure);
  if md5(v_def) <> '8b063562c38e07e919d0d5d76ab97d47' then raise exception 'asm_qual_sync changed since this migration was written: re-read it first.'; end if;
  v_old := $o$      v_has := exists (select 1 from public.asm_attempts t where t.assignment_id = g.id);$o$;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then raise exception 'asm_qual_sync: the attempts line found % times (expected once).', v_n; end if;
  execute replace(v_def, v_old, v_old || $n$
      -- rule-policy: technical asm-due-default-only 2026-12-17 owner (ASM-DUE-DEFAULT-ONLY): the unit's dates are only the default until the assessment opens; no configurable value.
      if g.available_from <= now() or v_has then
        v_from := g.available_from; v_due := g.due_at; v_late := g.due_at + make_interval(days => v_grace);
      end if;$n$);
end $$;
-- The batch-era master-window trigger also moved a Qualification assignment whose dates came from the master calendar
-- (window_from_master is set on insert when they match): Qualification rows are left to asm_qual_sync above.
do $$
declare v_def text; v_old text;
begin
  v_def := pg_get_functiondef('public.intake_units_asm_windows()'::regprocedure);
  if md5(v_def) <> 'f6ab6d72cb4477e95a2f5551d08e45b1' then raise exception 'intake_units_asm_windows changed since this migration was written: re-read it first.'; end if;
  v_old := $o$ where a.intake_unit_id = new.id and a.window_from_master and a.reassign_rule = 'follow_master' and a.status = 'open';$o$;
  if position(v_old in v_def) = 0 then raise exception 'intake_units_asm_windows: the update line was not found.'; end if;
  execute replace(v_def, v_old, $n$ where a.intake_unit_id = new.id and a.window_from_master and a.reassign_rule = 'follow_master' and a.status = 'open'
     -- rule-policy: technical asm-due-default-only 2026-12-17 owner (ASM-DUE-DEFAULT-ONLY): Qualification assessments follow asm_qual_sync (default until open); no configurable value.
     and not a.from_qualification;$n$);
end $$;
commit;
