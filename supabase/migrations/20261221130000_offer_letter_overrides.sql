-- OFFER-LETTER-OVERRIDES (owner 2026-12-21: "Missing course data must never block sending an offer letter"): a course / intake / fee value
-- the offer letter template uses (CRICOS code, course code, duration, fees, dates ...) that its source does not have is typed in the Issue
-- offer letter drawer for this letter only. portal_offer_letter_issue_template accepts it only where the source has none, checks it as the
-- course field is checked (amount, date, CRICOS code six digits and a letter ...), prints it, stores it on the letter's snapshot
-- (enrollment_offer_letters.manual_values: key, label, value, raw, mode 'letter', override true, by, at; variable_values) and never writes it
-- to the course, intake or fees. No initial fees in the course: the amount typed (fees.deposit) is what the student pays after signing.
-- The history note names the typed details ("Offer letter sent with manually entered: CRICOS course code"), never their values.
-- Student / application values keep their rules; a value the source has is never changed on the letter (no Edit fees).
-- The signing page and the signed copy use the stored PDF; a later re-render (Dates) prints the stored values.
-- No new column: the existing snapshot (manual_values) holds them. No AVETMISS data (the letter only).
-- rule-policy: system offer-letter-overrides 2026-12-21 owner (OFFER-LETTER-OVERRIDES): missing course values are typed for one letter; fixed, no configurable value.

create or replace function skyline_private.offer_override_value(p_var public.letter_variables, p_key text, p_input text, p_fmt text)
returns jsonb language plpgsql stable set search_path = public as $fn$
declare v text := btrim(coalesce(p_input, '')); v_base text := split_part(coalesce(p_key, ''), '#', 1); d date;
begin
 if p_var.format = 'money' then v := replace(regexp_replace(v, '^(AUD)?\s*\$?\s*', '', 'i'), ',', ''); end if;
 if v_base = 'course.cricos' then v := upper(v); end if;
 if v = '' then raise exception 'Enter the % for this offer letter', lower(p_var.label) using errcode = '22023'; end if;
 if p_var.format = 'money' then
  if v !~ '^\d{1,7}(\.\d{1,2})?$' or v::numeric > 1000000 then raise exception '%: enter an amount in dollars, e.g. 1250.00', p_var.label using errcode = '22023'; end if;
  return jsonb_build_object('raw', to_char(v::numeric, 'FM9999990.00'), 'printed', public.letter_format_money(v::numeric));
 end if;
 if p_var.format = 'date' then
  if v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '%: enter a date', p_var.label using errcode = '22023'; end if;
  begin d := v::date; exception when others then raise exception '%: enter a date', p_var.label using errcode = '22023'; end;
  return jsonb_build_object('raw', d::text, 'printed', public.letter_format_date(d::text, p_fmt));
 end if;
 if v_base = 'course.cricos' and v !~ '^[0-9]{6}[A-Z]$' then raise exception 'A CRICOS course code is six digits and a letter, e.g. 112739C.' using errcode = '22023'; end if;
 if v_base = 'course.code' and length(v) > 30 then raise exception 'A course code is at most 30 characters.' using errcode = '22023'; end if;
 if length(v) > (case when p_var.format = 'multiline' then 2000 else 200 end) then raise exception '%: this is too long', p_var.label using errcode = '22023'; end if;
 return jsonb_build_object('raw', v, 'printed', v);
end $fn$;
revoke all on function skyline_private.offer_override_value(public.letter_variables, text, text, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.portal_offer_letter_issue_template(p_application uuid, p_template uuid, p_template_version integer, p_file_name text, p_content_base64 text, p_manual jsonb DEFAULT '[]'::jsonb, p_conditions text DEFAULT ''::text, p_message text DEFAULT ''::text, p_override_note text DEFAULT ''::text, p_payment jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare a public.enrollment_applications; t hr.sign_templates; v_unmapped text[]; v_keys text[]; v_all jsonb; v_vals jsonb; k text; r public.letter_variables; m jsonb;
 v_missing text[] := '{}'; v_manual jsonb := '[]'::jsonb; v_used jsonb := '{}'::jsonb; v_bytes bytea; v_route jsonb; v_id uuid; v_name text; v_mismatch boolean;
 v_notes text[] := '{}'; v_conditions text; v_pay jsonb; v_given jsonb; v_deposit_cents integer; v_pay_line text;
 v_fmt text; v_today date; v_first_start date; v_iso text; v_orient date; v_printed text;
 v_typed text[] := '{}'; v_ovr jsonb; rd public.letter_variables;
begin
 select * into a from public.enrollment_applications where id = p_application for update;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 if not exists (select 1 from public.application_status_actions x where x.actor = 'staff' and x.from_status = a.status and x.kind = 'offer_letter') then
  raise exception 'An offer letter cannot be issued while the application is %', public.portal_status_label(a.status) using errcode = '22023';
 end if;
 select * into t from hr.sign_templates where id = p_template and category = 'student_offer_letter' and deleted_at is null;
 if not found then raise exception 'Choose an offer letter template' using errcode = '22023'; end if;
 if t.status <> 'active' then raise exception 'The template "%" is inactive', t.name using errcode = '22023'; end if;
 if t.version is distinct from p_template_version then raise exception 'The template "%" changed since the preview was made. Refresh the preview', t.name using errcode = '40001'; end if;
 v_unmapped := public.letter_template_unmapped(concat_ws(' ', t.title, t.header_html, t.body_html, t.footer_html));
 if cardinality(v_unmapped) > 0 then raise exception 'The template has unmapped variables: %', array_to_string(v_unmapped, ', ') using errcode = '22023'; end if;

 if p_manual is not null and jsonb_typeof(p_manual) <> 'array' then raise exception 'The letter details are not valid' using errcode = '22023'; end if;
 v_keys := public.letter_template_keys(case when (select count(*) from public.enrollment_application_courses x where x.application_id = a.id) > 1
   then concat_ws(' ', t.title, t.header_html, t.body_html, t.footer_html)
   else regexp_replace(concat_ws(' ', t.title, t.header_html, t.body_html, t.footer_html), '\{\{\s*#if multiple_courses\s*\}\}.*?\{\{\s*/if\s*\}\}', '', 'g') end);
 v_all := public.application_letter_values(a.id);
 v_vals := v_all -> 'values';
 -- OFFER-LETTER-OVERRIDES (owner 2026-12-21): staff enter the orientation date, and a course / intake / fee value (or one worked out from
 -- them) only when its source has none: typed for this letter only, never written to the course. Anything else comes from its source.
 for m in select x from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x loop
  if coalesce(m->>'key', '') ~ '^course\.orientation(#[0-9]+)?$' then continue; end if;
  select * into r from public.letter_variables where key = split_part(coalesce(m->>'key', ''), '#', 1);
  if r.key is null or not (r.source_kind in ('course', 'intake', 'fee', 'computed') or r.key ~ '^(course|fees)\.') then
   raise exception '% comes from % and cannot be typed in on the offer letter. Fix it there, then refresh the letter',
    coalesce(r.label, nullif(m->>'key', ''), 'A value'), coalesce(nullif(r.source_label, ''), 'its source') using errcode = '22023';
  end if;
  if not coalesce((v_vals -> (m->>'key') ->> 'missing')::boolean, true) then
   raise exception '% is already filled from % and cannot be changed on the offer letter', r.label, coalesce(nullif(r.source_label, ''), 'its source') using errcode = '22023';
  end if;
 end loop;
 v_fmt := coalesce(v_all -> 'context' ->> 'dateFormat', 'DD/MM/YYYY');
 v_today := (now() at time zone public.institution_tz())::date;
 v_first_start := case when coalesce(v_vals -> 'offer.first_start_date' ->> 'raw', '') ~ '^\d{4}-\d{2}-\d{2}' then left(v_vals -> 'offer.first_start_date' ->> 'raw', 10)::date
   when coalesce(v_vals -> 'course.start_date' ->> 'raw', '') ~ '^\d{4}-\d{2}-\d{2}' then left(v_vals -> 'course.start_date' ->> 'raw', 10)::date end;
 -- no_discount_strip: {{#if discount}} prints only when a course on the application has a discount
 if not exists (select 1 from public.enrollment_application_courses x where x.application_id = a.id and coalesce(x.discount_percent, 0) > 0) then
  v_keys := array(select k2 from unnest(v_keys) k2 where k2 not in ('fees.discount_percent', 'fees.discount_amount', 'fees.tuition_after_discount'));
 end if;
 -- Offer conditions come from the application (Change conditions); p_conditions is kept for old pages and ignored.
 v_conditions := coalesce(nullif(btrim((select c.conditions from public.enrollment_offer_conditions c where c.application_id = a.id)), ''), 'Nil');
 foreach k in array v_keys loop
  select * into r from public.letter_variables where key = split_part(k, '#', 1);
  if r.source_kind = 'render' then continue; end if;
  if r.source_kind = 'entered' then v_used := v_used || jsonb_build_object(k, v_conditions); continue; end if;
  if split_part(k, '#', 1) = 'course.orientation' then
   select x into m from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x where x->>'key' = k limit 1;
   v_iso := coalesce(nullif(btrim(coalesce(m->>'raw', '')), ''), case when btrim(coalesce(m->>'value', '')) ~ '^\d{4}-\d{2}-\d{2}$' then btrim(m->>'value') end,
     case when m is null and not coalesce((v_vals -> k ->> 'missing')::boolean, true) then left(v_vals -> k ->> 'raw', 10) end);
   if v_iso is null then v_missing := v_missing || r.label; continue; end if;
   begin v_orient := v_iso::date; exception when others then raise exception 'Enter the orientation date as a date' using errcode = '22023'; end;
   if v_orient < v_today then
    raise exception 'The orientation date cannot be in the past (today is %)', public.letter_format_date(v_today::text, v_fmt) using errcode = '22023';
   end if;
   if v_first_start is not null and v_orient >= v_first_start then
    raise exception 'The orientation date must be before the course start date (%)', public.letter_format_date(v_first_start::text, v_fmt) using errcode = '22023';
   end if;
   v_printed := public.letter_format_date(v_orient::text, v_fmt);
   v_used := v_used || jsonb_build_object(k, v_printed);
   if m is not null then
    v_manual := v_manual || jsonb_build_array(jsonb_build_object('key', k, 'label', r.label, 'value', v_printed, 'raw', v_orient::text, 'mode', 'letter', 'by', auth.uid(), 'at', now()));
    v_notes := v_notes || (r.label || ' ' || v_printed);
   end if;
   continue;
  end if;
  if not coalesce((v_vals -> k ->> 'missing')::boolean, true) then
   v_used := v_used || jsonb_build_object(k, v_vals -> k ->> 'value');
  elsif r.required or r.source_kind in ('course', 'intake', 'fee') or k ~ '^(course|fees)\.' then
   select x into m from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x where x->>'key' = k limit 1;
   if m is not null and (r.source_kind in ('course', 'intake', 'fee', 'computed') or k ~ '^(course|fees)\.') then
    v_ovr := skyline_private.offer_override_value(r, k, coalesce(nullif(btrim(coalesce(m->>'raw', '')), ''), m->>'value'), v_fmt);
    v_used := v_used || jsonb_build_object(k, v_ovr->>'printed');
    v_manual := v_manual || jsonb_build_array(jsonb_build_object('key', k, 'label', r.label, 'value', v_ovr->>'printed', 'raw', v_ovr->>'raw', 'mode', 'letter',
      'override', true, 'by', auth.uid(), 'at', now()));
    v_typed := v_typed || r.label;
   else
    v_missing := v_missing || r.label;
   end if;
  else
   v_used := v_used || jsonb_build_object(k, '');
  end if;
 end loop;
 if cardinality(v_missing) > 0 then
  raise exception '% detail(s) missing: %. Enter them under Missing details for this offer letter, or fill them where they come from', cardinality(v_missing), array_to_string(v_missing, ', ') using errcode = '22023';
 end if;

 -- The initial deposit the student pays through Stripe after signing: always the course's stored deposit (fees.deposit), never an amount
 -- from the browser. A payment the browser sends must equal it.
 v_deposit_cents := (select sum(round((x -> 'fees.deposit' ->> 'raw')::numeric * 100))::integer from jsonb_array_elements(coalesce(v_all -> 'courses', '[]'::jsonb)) x where coalesce(x -> 'fees.deposit' ->> 'raw', '') ~ '^[0-9]+(\.[0-9]+)?$'); if v_deposit_cents is null then v_deposit_cents := case when coalesce(v_vals -> 'fees.deposit' ->> 'raw', '') ~ '^[0-9]+(\.[0-9]+)?$' then round((v_vals -> 'fees.deposit' ->> 'raw')::numeric * 100)::integer end; end if;
 -- OFFER-LETTER-OVERRIDES: no initial fees in the course: the amount typed for this letter (Missing details) is what the student pays.
 if v_deposit_cents is null then
  select x into m from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x where x->>'key' = 'fees.deposit' limit 1;
  if m is not null then
   select * into rd from public.letter_variables where key = 'fees.deposit';
   v_ovr := skyline_private.offer_override_value(rd, 'fees.deposit', coalesce(nullif(btrim(coalesce(m->>'raw', '')), ''), m->>'value'), v_fmt);
   v_deposit_cents := round((v_ovr->>'raw')::numeric * 100)::integer;
   if not exists (select 1 from jsonb_array_elements(v_manual) x where x->>'key' = 'fees.deposit') then
    v_manual := v_manual || jsonb_build_array(jsonb_build_object('key', 'fees.deposit', 'label', rd.label, 'value', v_ovr->>'printed', 'raw', v_ovr->>'raw', 'mode', 'letter',
      'override', true, 'by', auth.uid(), 'at', now()));
    v_typed := v_typed || rd.label;
   end if;
  end if;
 end if;
 -- a typed value the letter does not use is refused (nothing is stored that the letter does not print or charge)
 select x into m from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x
  where coalesce(x->>'key', '') !~ '^course\.orientation(#[0-9]+)?$' and not exists (select 1 from jsonb_array_elements(v_manual) y where y->>'key' = x->>'key') limit 1;
 if m is not null then
  raise exception '% is not used on this offer letter', coalesce((select l.label from public.letter_variables l where l.key = split_part(m->>'key', '#', 1)), m->>'key') using errcode = '22023';
 end if;
 if v_deposit_cents is null or v_deposit_cents < 50 then
  raise exception 'Set the Application / Enrolment fee and the Material fee in the course''s fees (Course setup) before issuing the offer letter: they are the initial fees paid after signing' using errcode = '22023';
 end if;
 if p_payment is not null and jsonb_typeof(p_payment) = 'object' then
  v_given := hr.sign_payment_input(p_payment || jsonb_build_object('timing', 'after_sign'), 'Initial deposit');
  if (v_given->>'amount_cents')::integer is distinct from v_deposit_cents then
   raise exception 'The payment amount (%) must equal the initial deposit (%)', to_char((v_given->>'amount_cents')::integer / 100.0, 'FM999,999,990.00'),
    to_char(v_deposit_cents / 100.0, 'FM999,999,990.00') using errcode = '22023';
  end if;
 end if;
 v_pay := hr.sign_payment_input(jsonb_build_object('amount_cents', v_deposit_cents, 'currency', 'aud', 'description', 'Initial fees (enrolment and material)', 'timing', 'after_sign'), 'Initial fees');
 v_pay_line := 'Initial fees (enrolment and material) ' || upper(v_pay->>'currency') || ' ' || to_char(v_deposit_cents / 100.0, 'FM999,999,990.00') || ', sent in a separate email with the pay link after signing (nothing is paid at signing)';

 begin v_bytes := decode(coalesce(p_content_base64, ''), 'base64'); exception when others then raise exception 'The letter is not a PDF' using errcode = '22023'; end;
 if v_bytes is null or length(v_bytes) < 5 or substring(v_bytes from 1 for 5) <> '\x255044462d'::bytea then raise exception 'The letter is not a PDF' using errcode = '22023'; end if;
 if length(v_bytes) > 3145728 then raise exception 'The letter is larger than 3 MB' using errcode = '22023'; end if;
 v_mismatch := public.application_declaration_mismatch(a.id);
 if v_mismatch and nullif(btrim(coalesce(p_override_note, '')), '') is null then
  raise exception 'The declarant name and digital signature do not match. Add a note to issue the offer letter anyway' using errcode = '22023';
 end if;
 v_route := public.application_offer_recipient(a.id);
 if coalesce(v_route->>'email', '') = '' then raise exception 'There is no email address to send the offer letter to' using errcode = '22023'; end if;
 select coalesce((select p.full_name from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1), (select c.name from public.cms_users c where c.auth_user_id = auth.uid() limit 1), auth.jwt()->>'email', '') into v_name;
 insert into public.enrollment_offer_letters(application_id, tenant_id, source, template_id, file_name, size_bytes, sha256, content, message, override_note,
   recipient_kind, recipient_name, recipient_email, issued_by, issued_by_name, template_name, template_version, variable_values, manual_values,
   payment_amount_cents, payment_currency, payment_description, payment_note)
 values (a.id, a.tenant_id, 'template', t.id, left(coalesce(nullif(btrim(p_file_name), ''), 'Offer letter.pdf'), 200), length(v_bytes), encode(extensions.digest(v_bytes, 'sha256'), 'hex'), v_bytes,
   left(coalesce(p_message, ''), 2000), left(coalesce(p_override_note, ''), 500), v_route->>'kind', coalesce(v_route->>'name', ''), v_route->>'email', auth.uid(), coalesce(v_name, ''),
   t.name, t.version, v_used, v_manual,
   (v_pay->>'amount_cents')::integer, v_pay->>'currency', v_pay->>'description', null)
 returning id into v_id;
 perform set_config('portal.offer_command', a.id::text, true);
 perform public.portal_set_application_status(a.id, 'offer_issued',
   left(concat_ws(' · ', 'Offer letter sent to ' || (v_route->>'kind') || ' ' || (v_route->>'email') || ' (template "' || t.name || '" v' || t.version || ')', nullif(btrim(p_message), ''),
     case when cardinality(v_typed) > 0 then 'Offer letter sent with manually entered: ' || array_to_string(array(select x from unnest(v_typed) with ordinality u(x, n) group by x order by min(n)), ', ') end,
     case when cardinality(v_notes) > 0 then 'Entered: ' || array_to_string(v_notes, '; ') end, v_pay_line,
     case when v_mismatch then 'Declaration mismatch accepted: ' || btrim(p_override_note) end), 1000));
 perform set_config('portal.offer_command', '', true);
 return jsonb_build_object('id', v_id, 'recipient', v_route, 'manual', v_manual, 'payment', v_pay);
end $function$;
