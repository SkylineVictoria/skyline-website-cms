-- ASM-OFFICE-IN-PERSON (owner 2026-12-02): the admin completes office use at the college, in person with the student.
-- (1) A required confirmation: "I confirm the student was shown their result and advised of their appeal rights in person." It is
--     stored on the office-use row (in_person_confirmed, by whom, when, the statement) and in the audit log.
-- (2) The office-use date the admin picks is server-checked: on or after the final marking date of the result and not after today
--     (Melbourne).
-- (3) Office use no longer changes attempt or marking dates (the form's date edits are removed); the separate admin correction
--     (asm_attempt_dates_correct, with a reason, the same date rules) stays.
-- Completing office use completes the assessment for Competent (20) and Not Yet Competent on the last attempt (30) alike
-- (asm_outcome_apply, unchanged).
begin;

alter table public.asm_office_use add column if not exists in_person_confirmed boolean not null default false;
alter table public.asm_office_use add column if not exists in_person_confirmed_by uuid;
alter table public.asm_office_use add column if not exists in_person_confirmed_at timestamptz;
alter table public.asm_office_use add column if not exists in_person_statement text;
comment on column public.asm_office_use.in_person_confirmed is 'ASM-OFFICE-IN-PERSON: the admin confirmed the student was shown their result and advised of their appeal rights in person (required to complete office use from 2026-12-02; earlier rows false).'; -- rule-policy: technical asm-office-in-person ASM-OFFICE-IN-PERSON (owner 2026-12-02): office use records the in-person confirmation; no configurable value.

create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- (1) + (2) + (3): checks before anything is written
select pg_temp.patch_once('public.asm_office_use_confirm(jsonb)'::regprocedure,
  $a$if v_date is null then raise exception 'Enter the office-use date.' using errcode = '23514'; end if;$a$,
  $b$if v_date is null then raise exception 'Enter the office-use date.' using errcode = '23514'; end if;
  -- ASM-OFFICE-IN-PERSON (owner 2026-12-02)
  if coalesce(p_data->>'inPersonConfirmed', '') <> 'true' then raise exception 'Confirm that the student was shown their result and advised of their appeal rights in person.' using errcode = '23514'; end if; -- rule-policy: technical asm-office-in-person ASM-OFFICE-IN-PERSON (owner 2026-12-02): the in-person confirmation is required; no configurable value.
  if jsonb_array_length(coalesce(p_data->'dates', '[]'::jsonb)) > 0 then raise exception 'Office use does not change attempt or marking dates; use the date correction (with a reason).' using errcode = '22023'; end if;
  if v_date > (now() at time zone public.institution_tz())::date then raise exception 'The office-use date cannot be after today.' using errcode = '23514'; end if;
  if v_date < (select max(t.marked_on) from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids) where o.id = u.outcome_id) then
    raise exception 'The office-use date cannot be before the final marking date (%).', to_char((select max(t.marked_on) from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids) where o.id = u.outcome_id), 'DD/MM/YYYY') using errcode = '23514'; end if;$b$);
select pg_temp.patch_once('public.asm_office_use_confirm(jsonb)'::regprocedure,
  $a$for x in select * from jsonb_array_elements(coalesce(p_data->'dates', '[]'::jsonb)) loop$a$,
  $b$for x in select * from jsonb_array_elements('[]'::jsonb) loop -- ASM-OFFICE-IN-PERSON: office use changes no dates (refused above)$b$);
select pg_temp.patch_once('public.asm_office_use_confirm(jsonb)'::regprocedure,
  $a$signature_png = v_sig, office_date = v_date, note = nullif(btrim(coalesce(p_data->>'note', '')), '') where id = u.id;$a$,
  $b$signature_png = v_sig, office_date = v_date, note = nullif(btrim(coalesce(p_data->>'note', '')), ''),
    in_person_confirmed = true, in_person_confirmed_by = auth.uid(), in_person_confirmed_at = now(),
    in_person_statement = 'I confirm the student was shown their result and advised of their appeal rights in person.' where id = u.id;$b$);
select pg_temp.patch_once('public.asm_office_use_confirm(jsonb)'::regprocedure,
  $a$jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'initials', v_initials, 'officeDate', v_date, 'datesChanged', n, 'avetmiss', v_code), u.tenant_id);$a$,
  $b$jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'initials', v_initials, 'officeDate', v_date, 'datesChanged', n, 'avetmiss', v_code,
      'inPersonConfirmed', true, 'inPersonStatement', 'I confirm the student was shown their result and advised of their appeal rights in person.'), u.tenant_id);$b$);

commit;
