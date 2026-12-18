-- PAYMENTS-LAYOUT (owner 2026-12-18): an instalment's staff note shows its date and author on the Payments tab, so the plan's instalment
-- data carries the date the note was written (accountant_note_at, already stored; staff only, like the note). Display data only.
-- No AVETMISS data. rules-register: none display data only (the note's date on the Payments tab)
-- rule-policy: technical payments-layout 2026-12-18 owner (PAYMENTS-LAYOUT): adds the note's date to the staff plan view; no configurable value.

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then raise exception '%: expected % copies of "%", found %', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n; end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;
select pg_temp.patch_fn('public.payment_plan_full_json_base(uuid,text)'::regprocedure, array[
  '''accountantNoteBy'', case when v_staff then i.accountant_note_by end',
  '''accountantNoteBy'', case when v_staff then i.accountant_note_by end, ''accountantNoteAt'', case when v_staff then i.accountant_note_at end', '1']);
