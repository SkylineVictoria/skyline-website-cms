-- TRAINER-NO-COURSE-NEEDED (owner 2026-12-21: "Make him active plz don't wait for admin remove that confirm plz"; "We don't need cources
-- activated on slit just need to grab what he has plz"). A trainer is activated, reactivated and saved without being linked to a Skyline
-- course: what they hold is read from their certificates (TRAINER-QUALS-TGA) and kept with their record. Classes still take only a
-- course's linked trainers (COURSE-TRAINERS-ONLY, unchanged). Not AVETMISS (no reportable column).
-- Rollback (manual): put back the "This trainer has no courses yet" refusal in the three functions.
-- rules-register: TRAINER-NO-COURSE-NEEDED
begin;

do $$
declare f text; def text;
  old text := $o$raise exception 'This trainer has no courses yet. A trainer''s courses come from the TAE and trade certificates they upload: send them the documents link.' using errcode = '23514';$o$;
  -- rule-policy: technical trainer-no-course-needed 2026-12-21 owner (TRAINER-NO-COURSE-NEEDED): a trainer needs no Skyline course to be active; no configurable value.
  new text := $o$null; -- TRAINER-NO-COURSE-NEEDED (owner 2026-12-21): a trainer is active without a Skyline course; their qualifications come from their certificates$o$;
begin
  foreach f in array array['public.hr_admin_staff_activate_account(uuid,text,date,uuid,boolean)', 'public.hr_admin_emp_save(uuid,jsonb)', 'public.hr_admin_staff_activate(uuid,text)'] loop
    def := pg_get_functiondef(f::regprocedure);
    if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception '%: trainer course refusal not found once.', f; end if;
    execute replace(def, old, new);
  end loop;
end $$;

commit;
