-- BARE-BATCH-ALLOWED (owner 2026-12-17: "allow me to create batch plz", on New batch refused with "A batch is made only with an Active or
-- Deferred student in it"). Not AVETMISS (no reportable column added or changed). rules-register: NEW-BATCH-BARE
-- NEW-BATCH-BARE (20261217210000) makes a batch by hand with a name and seats only: inactive (held_at set), no class times, trainer, room or
-- student. The deferred check BATCH-AT-FIRST-STUDENT refused it at commit (an inactive batch holds no resources, so batch_holds_resources is
-- false). A batch made by hand that is inactive is allowed: it holds nothing; moving a student in switches it on and sets its class times.
-- Every other batch is checked as before. No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical new-batch-bare 2026-12-17 owner (NEW-BATCH-BARE): a batch made by hand starts inactive with nothing booked; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.intake_batches_need_student()'::regprocedure)) <> '9bff30ad8a3bb9cb51ca71467724d359' then raise exception 'intake_batches_need_student changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.intake_batches_need_student()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 select * into b from public.intake_batches where id = new.id;
 if b.id is null or b.archived_at is not null then return null; end if;
 -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the Regular / PreReq batches of an intake side; catch-up (unchanged) and a course intake's own technical batch (no side) are not checked; no configurable value.
 if coalesce(b.cohort_type, 'regular') not in ('regular', 'prerequisite') or (b.group_id is null and b.parallel_of is null) then return null; end if;
 -- NEW-BATCH-BARE: a batch made by hand and inactive holds nothing; it is allowed without a student
 -- rule-policy: technical new-batch-bare 2026-12-17 owner (NEW-BATCH-BARE): a batch made by hand starts inactive with nothing booked; no configurable value.
 if coalesce(b.made_manually, false) and not coalesce(b.is_active, true) and b.held_at is not null then return null; end if;
 if public.batch_holds_resources(b.id) then
  return null;
 end if;
 raise exception 'A batch is made only with an Active or Deferred student in it: assign the student on Cohorts (pick the trainer and the room) and their batch is made for them.'
  using errcode = '23514';
end $function$;
