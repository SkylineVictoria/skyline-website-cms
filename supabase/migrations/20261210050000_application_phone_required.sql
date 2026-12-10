-- APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a student application is not submitted, and not sent to the student, without a mobile
-- or phone number for the student (at least one; mobile preferred), whoever fills it (student, agent, staff).
-- 1. public.application_phone(application): the student's number, mobile first: answer / student detail "mobile", then "phone", then the
--    student record's phone column. Null when there is none.
-- 2. portal_validate_submission (Submit, the wizard's "ready" progress): refuses an application without one ("...: mobile", so the
--    wizard sends the user to Personal details), whatever admissions.application_mobile_required says (that rule still makes a
--    mobile specifically required when SLIT publishes it).
-- 3. portal_wizard_invite_begin (Send to student to review & sign): refused without one, except a resend of an application that is
--    already with the student (the student adds it on Personal details; Submit checks it).
-- 4. skyline_private.student_sign (the student's signature that submits or resubmits; the only way to Submitted): refused without one,
--    so a resubmit after Action required is checked too. aXcelerate imports and fixtures that set a status directly are not.
-- 5. application_letter_values: {{student.mobile}} on the offer letter = the mobile answer, else application_phone (phone answer /
--    student record phone).
-- Existing drafts: unchanged; they cannot be submitted until a number is added. Past submitted applications are not re-checked.
-- Down: drop the inserted lines (each marked APPLICATION-PHONE-REQUIRED) by re-creating the four patched functions; drop application_phone.
begin;

create or replace function public.application_phone_of(p_values jsonb, p_student uuid) returns text
language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): where the student's number is read (mobile first); no configurable value.
  select coalesce(nullif(btrim(d->>'mobile'), ''), nullif(btrim(v->>'mobile'), ''), nullif(btrim(d->>'phone'), ''), nullif(btrim(v->>'phone'), ''),
                  nullif(btrim(s.phone), ''))
    from (select coalesce(p_values, '{}'::jsonb) v) x
    left join public.enrollment_students s on s.id = p_student
    cross join lateral (select coalesce(s.details, '{}'::jsonb) d) y;
$$;

create or replace function public.application_phone(p_application uuid) returns text
language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the number of one application, read as application_phone_of does; no configurable value.
  select public.application_phone_of(a.data->'values', a.student_id) from public.enrollment_applications a where a.id = p_application;
$$;

revoke all on function public.application_phone_of(jsonb, uuid), public.application_phone(uuid) from public, anon, authenticated;
grant execute on function public.application_phone_of(jsonb, uuid), public.application_phone(uuid) to service_role;

create or replace function pg_temp.aph_patch(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_n int;
begin
  v_n := (length(v_def) - length(replace(v_def, p_from, ''))) / greatest(length(p_from), 1);
  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the patch helper stops unless the anchor is found exactly once; no configurable value.
  if v_n <> 1 then raise exception 'APPLICATION-PHONE-REQUIRED patch: % contains the anchor % times, expected 1', p_fn, v_n; end if;
  execute replace(v_def, p_from, p_to);
end $$;

-- 2. Submit check.
select pg_temp.aph_patch('public.portal_validate_submission(uuid)'::regprocedure,
  $f$ if vals->>'email' is distinct from vals->>'confirm_email' then raise exception 'Email confirmation does not match' using errcode='22023'; end if;$f$,
  $t$ -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number for the student before submitting; no configurable value.
 if public.application_phone(a.id) is null then raise exception 'Add the student''s mobile (or phone) number: mobile' using errcode='22023'; end if;
 if vals->>'email' is distinct from vals->>'confirm_email' then raise exception 'Email confirmation does not match' using errcode='22023'; end if;$t$);

-- 3. Send to student.
select pg_temp.aph_patch('public.portal_wizard_invite_begin(uuid,text,text)'::regprocedure,
  $f$  return skyline_private.reserve_student_application_invite(a, email_address, p_hash, auth.uid());$f$,
  $t$  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number before the application goes to the student (a resend while it is with the student is not stopped); no configurable value.
  if public.application_phone(a.id) is null and skyline_private.handoff_state(a.id) is distinct from 'with_student' then
    raise exception 'Add the student''s mobile (or phone) number on Personal details before sending the application to the student' using errcode = '22023';
  end if;
  return skyline_private.reserve_student_application_invite(a, email_address, p_hash, auth.uid());$t$);

-- 4. The signature that submits or resubmits (the only way to Submitted since SUBMITTED-NEEDS-SIGNATURE).
-- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the student_sign patch that refuses a signature without a number; no configurable value.
select pg_temp.aph_patch('skyline_private.student_sign(public.enrollment_applications,text,text,jsonb,text)'::regprocedure,
  $f$ v_age := skyline_private.application_age(a.id);$f$,
  $t$ -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): no signed submit or resubmit without a mobile or phone number; no configurable value.
 if public.application_phone(a.id) is null then
  raise exception 'Add your mobile (or phone) number on Personal details before signing: mobile' using errcode='22023';
 end if;
 v_age := skyline_private.application_age(a.id);$t$);

-- 5. Offer letter {{student.mobile}}.
select pg_temp.aph_patch('public.application_letter_values(uuid)'::regprocedure,
  $f$    if r.key = 'student.nationality' and raw = '' then raw := btrim(coalesce(v ->> 'citizenship', '')); src := 'Application form › Citizenship'; end if;$f$,
  $t$    if r.key = 'student.nationality' and raw = '' then raw := btrim(coalesce(v ->> 'citizenship', '')); src := 'Application form › Citizenship'; end if;
    -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the letter's mobile falls back to the student's phone; no configurable value.
    if r.key = 'student.mobile' and raw = '' then raw := coalesce(public.application_phone(a.id), ''); src := 'Application form › Mobile (or phone)'; end if;$t$);

commit;
