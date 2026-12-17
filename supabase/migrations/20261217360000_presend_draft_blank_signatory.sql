-- PRESEND-DRAFT-BLANK-SIGNATORY (owner 2026-12-18, bug 1 of the ZZTEST run): Add business opens the application draft before anyone has
-- chosen SLIT's signatory, and agency_onboarding_presend_save stored the blank name / position as null, which the table refuses
-- (admin_name / admin_position are not null, default ''): "null value in column admin_name ... violates not-null constraint" (hosted log
-- 2026-12-17 15:33 UTC), so the business page showed the generic error and the draft was not started. A blank signatory is now kept as
-- empty text in a draft (Send still needs a name and position, checked by document-signing before it sends). Patched in place.
-- rules-register: none bug fix, a draft may be saved before the signatory is chosen as it always was meant to be

do $mig$
declare d text; d0 text;
begin
  d := pg_get_functiondef('public.agency_onboarding_presend_save(uuid,jsonb)'::regprocedure); d0 := d;
  -- rule-policy: technical presend-draft-blank-signatory 2026-12-18 owner (bug 1): a draft keeps a blank signatory as empty text; no configurable value.
  if (select count(*) from regexp_matches(d, 'admin_name = nullif\(public\.agency_onboarding_clean\(p_data->>''adminName'', 150\), ''''\), admin_position = nullif\(public\.agency_onboarding_clean\(p_data->>''adminPosition'', 150\), ''''\)', 'g')) <> 1 then
    raise exception 'PRESEND-DRAFT-BLANK-SIGNATORY: anchor not found once in agency_onboarding_presend_save (re-read the live definition)';
  end if;
  -- rule-policy: technical presend-draft-blank-signatory 2026-12-18 owner (bug 1): a draft keeps a blank signatory as empty text; no configurable value.
  d := replace(d, 'admin_name = nullif(public.agency_onboarding_clean(p_data->>''adminName'', 150), ''''), admin_position = nullif(public.agency_onboarding_clean(p_data->>''adminPosition'', 150), '''')',
                  -- rule-policy: technical presend-draft-blank-signatory 2026-12-18 owner (bug 1): a draft keeps a blank signatory as empty text; no configurable value.
                  'admin_name = coalesce(public.agency_onboarding_clean(p_data->>''adminName'', 150), ''''), admin_position = coalesce(public.agency_onboarding_clean(p_data->>''adminPosition'', 150), '''')');
  if d = d0 then raise exception 'PRESEND-DRAFT-BLANK-SIGNATORY: nothing changed'; end if;
  execute d;
end $mig$;
