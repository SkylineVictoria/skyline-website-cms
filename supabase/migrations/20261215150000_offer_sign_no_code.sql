-- OFFER-SIGN-NO-CODE (owner 2026-12-15): the student signs the offer letter for the application from the emailed signing link alone,
-- with no extra one-time email code. New offer-letter signing requests are made with require_code = false; open (not yet signed)
-- offer-letter requests stop asking for it. The signature record keeps everything else (link token, consent, name, IP, user agent,
-- document hash, audit events). Other documents keep their own setting (require_code stays as it is for them).
begin;

do $$
declare d text := pg_get_functiondef('public.notification_delivery_offer_signing(uuid,uuid,integer,boolean,text)'::regprocedure);
        a text := '''student_offer_letter'', v_days, 0, l.id, true)';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'notification_delivery_offer_signing: anchor not found once'; end if;
  -- rule-policy: technical offer-sign-no-code 2026-12-15 owner (OFFER-SIGN-NO-CODE): offer letters are signed from the link, no email code; no configurable value.
  execute replace(d, a, '''student_offer_letter'', v_days, 0, l.id, false)');
end $$;

update hr.sign_requests set require_code = false
 where offer_letter_id is not null and require_code and state in ('draft', 'sending', 'sent', 'viewed', 'email_failed', 'partial');

commit;
