-- OFFER-AUTOFILL (owner, 2026-12-07: "Offer letter: two fixes, then the offer letter flow is done").
-- 1. Every variable of an offer letter comes from its source (LMS course / intake / fees, the application, the agent / agency, Website
--    settings, Business Rules); staff enter only the orientation date. portal_offer_letter_issue_template refuses any other hand-filled
--    value, refuses a letter while a course / intake / fee value it prints (or any required value) is missing, and checks the orientation
--    date: required, not in the past and strictly before the first course start date (Melbourne). An optional value the source does not
--    have (e.g. middle name) prints blank.
-- 2. No "I elect to pay more than the required pre-paid fee" answer: the student pays exactly the initial deposit of the course's fees
--    through Stripe. The payment is built here from the stored deposit only (a payment sent by the browser must equal it); the default
--    signing layout and a saved layout have no YES / NO field; the active offer letter template gets a new version without the wording.
--    Signed letters, their stored copies and their recorded answer stay as they are.
-- 3. Offer conditions ({{offer.conditions}}, owner 2026-12-07): an optional text kept on the application (public.enrollment_offer_conditions,
--    one row per application), set by staff from the Issue offer letter drawer ("Change conditions", portal_offer_conditions_set, audited);
--    the letter prints "Nil" when it is empty. The issue RPC reads it; a conditions text sent with the letter is ignored.

create table if not exists public.enrollment_offer_conditions (
  application_id uuid primary key references public.enrollment_applications(id) on delete cascade,
  conditions text not null default '' check (char_length(conditions) <= 2000),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.enrollment_offer_conditions is 'Offer conditions of an application, printed on its offer letter as {{offer.conditions}} ("Nil" when empty). Written only by portal_offer_conditions_set.';
alter table public.enrollment_offer_conditions enable row level security;
revoke all on table public.enrollment_offer_conditions from public, anon, authenticated;
select public.admin_view_attach('public.enrollment_offer_conditions');

create or replace function public.portal_offer_conditions(p_application uuid) returns text
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.portal_is_slit_admin() or not public.portal_can_access_application(p_application) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 return coalesce((select c.conditions from public.enrollment_offer_conditions c where c.application_id = p_application), '');
end $$;

create or replace function public.portal_offer_conditions_set(p_application uuid, p_conditions text) returns text
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; v text := btrim(coalesce(p_conditions, '')); v_old text;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 if char_length(v) > 2000 then raise exception 'Offer conditions can be at most 2,000 characters' using errcode = '22023'; end if;
 if v ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' then raise exception 'Offer conditions can only hold text' using errcode = '22023'; end if;
 v_old := coalesce((select c.conditions from public.enrollment_offer_conditions c where c.application_id = a.id), '');
 if v_old = v then return v; end if;
 insert into public.enrollment_offer_conditions(application_id, conditions, updated_by, updated_at) values (a.id, v, auth.uid(), now())
 on conflict (application_id) do update set conditions = excluded.conditions, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
 insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
 values (auth.uid(), coalesce(auth.jwt()->>'email', 'Authorized reviewer'), 'slit_admin', 'offer_conditions_set', 'application', a.id::text, a.id,
   jsonb_build_object('old', left(v_old, 500), 'new', left(v, 500)));
 return v;
end $$;
revoke all on function public.portal_offer_conditions(uuid) from public, anon;
revoke all on function public.portal_offer_conditions_set(uuid, text) from public, anon;
grant execute on function public.portal_offer_conditions(uuid) to authenticated;
grant execute on function public.portal_offer_conditions_set(uuid, text) to authenticated;
update public.letter_variables set source_label = 'Application › Offer conditions (Issue offer letter › Change conditions)' where key = 'offer.conditions';

create or replace function public.portal_offer_letter_issue_template(p_application uuid, p_template uuid, p_template_version integer, p_file_name text, p_content_base64 text,
  p_manual jsonb default '[]'::jsonb, p_conditions text default '', p_message text default '', p_override_note text default '', p_payment jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare a public.enrollment_applications; t hr.sign_templates; v_unmapped text[]; v_keys text[]; v_all jsonb; v_vals jsonb; k text; r public.letter_variables; m jsonb;
 v_missing text[] := '{}'; v_manual jsonb := '[]'::jsonb; v_used jsonb := '{}'::jsonb; v_bytes bytea; v_route jsonb; v_id uuid; v_name text; v_mismatch boolean;
 v_notes text[] := '{}'; v_conditions text; v_pay jsonb; v_given jsonb; v_deposit_cents integer; v_pay_line text;
 v_fmt text; v_today date; v_first_start date; v_iso text; v_orient date; v_printed text;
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

 -- Only the orientation date is entered by staff; everything else comes from its source.
 if p_manual is not null and jsonb_typeof(p_manual) <> 'array' then raise exception 'The letter details are not valid' using errcode = '22023'; end if;
 for m in select x from jsonb_array_elements(coalesce(p_manual, '[]'::jsonb)) x loop
  if coalesce(m->>'key', '') !~ '^course\.orientation(#[0-9]+)?$' then
   select * into r from public.letter_variables where key = split_part(coalesce(m->>'key', ''), '#', 1);
   raise exception '% comes from % and cannot be typed in on the offer letter. Fix it there, then refresh the letter',
    coalesce(r.label, nullif(m->>'key', ''), 'A value'), coalesce(nullif(r.source_label, ''), 'its source') using errcode = '22023';
  end if;
 end loop;

 v_keys := public.letter_template_keys(case when (select count(*) from public.enrollment_application_courses x where x.application_id = a.id) > 1
   then concat_ws(' ', t.title, t.header_html, t.body_html, t.footer_html)
   else regexp_replace(concat_ws(' ', t.title, t.header_html, t.body_html, t.footer_html), '\{\{\s*#if multiple_courses\s*\}\}.*?\{\{\s*/if\s*\}\}', '', 'g') end);
 v_all := public.application_letter_values(a.id);
 v_vals := v_all -> 'values';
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
   v_missing := v_missing || r.label;
  else
   v_used := v_used || jsonb_build_object(k, '');
  end if;
 end loop;
 if cardinality(v_missing) > 0 then
  raise exception '% detail(s) missing: %. Fill them where they come from, then refresh the letter', cardinality(v_missing), array_to_string(v_missing, ', ') using errcode = '22023';
 end if;

 -- The initial deposit the student pays through Stripe after signing: always the course's stored deposit (fees.deposit), never an amount
 -- from the browser. A payment the browser sends must equal it.
 v_deposit_cents := case when coalesce(v_vals -> 'fees.deposit' ->> 'raw', '') ~ '^[0-9]+(\.[0-9]+)?$' then round((v_vals -> 'fees.deposit' ->> 'raw')::numeric * 100)::integer end;
 if v_deposit_cents is null or v_deposit_cents < 50 then
  raise exception 'Set the initial deposit in the course''s fees (Course setup) before issuing the offer letter' using errcode = '22023';
 end if;
 if p_payment is not null and jsonb_typeof(p_payment) = 'object' then
  v_given := hr.sign_payment_input(p_payment || jsonb_build_object('timing', 'after_sign'), 'Initial deposit');
  if (v_given->>'amount_cents')::integer is distinct from v_deposit_cents then
   raise exception 'The payment amount (%) must equal the initial deposit (%)', to_char((v_given->>'amount_cents')::integer / 100.0, 'FM999,999,990.00'),
    to_char(v_deposit_cents / 100.0, 'FM999,999,990.00') using errcode = '22023';
  end if;
 end if;
 v_pay := hr.sign_payment_input(jsonb_build_object('amount_cents', v_deposit_cents, 'currency', 'aud', 'description', 'Initial deposit', 'timing', 'after_sign'), 'Initial deposit');
 v_pay_line := 'Initial deposit ' || upper(v_pay->>'currency') || ' ' || to_char(v_deposit_cents / 100.0, 'FM999,999,990.00') || ' payable through Stripe after signing';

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
     case when cardinality(v_notes) > 0 then 'Entered: ' || array_to_string(v_notes, '; ') end, v_pay_line,
     case when v_mismatch then 'Declaration mismatch accepted: ' || btrim(p_override_note) end), 1000));
 perform set_config('portal.offer_command', '', true);
 return jsonb_build_object('id', v_id, 'recipient', v_route, 'manual', v_manual, 'payment', v_pay);
end $$;

-- The default signing layout (a letter without a saved layout): initials on every page, the signature and the date; no YES / NO answer.
create or replace function public.offer_letter_default_layout(p_pages integer) returns jsonb language sql immutable set search_path = pg_catalog as $$
 select coalesce((select jsonb_agg(jsonb_build_object('type', 'initials', 'page', p, 'x', 0.80, 'y', 0.905, 'w', 0.12, 'h', 0.03, 'label', 'Initials')) from generate_series(1, greatest(p_pages, 1)) p), '[]'::jsonb)
  || jsonb_build_array(
   jsonb_build_object('type', 'signature', 'page', greatest(p_pages, 1), 'x', 0.35, 'y', 0.75, 'w', 0.35, 'h', 0.06, 'label', 'Student signature'),
   jsonb_build_object('type', 'date', 'page', greatest(p_pages, 1), 'x', 0.35, 'y', 0.82, 'w', 0.20, 'h', 0.03, 'label', 'Date'));
$$;

-- A saved signing layout never keeps a YES / NO answer (a browser still on the old page may send one: it is left out, not refused).
create or replace function public.portal_offer_letter_sign_layout(p_letter uuid, p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.enrollment_offer_letters; f jsonb; v_out jsonb := '[]'::jsonb; v_type text; v_auto text;
begin
 select * into l from public.enrollment_offer_letters where id = p_letter for update;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(l.application_id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 if l.accepted_at is not null then raise exception 'This offer was already accepted' using errcode = '22023'; end if;
 if jsonb_typeof(p_layout) <> 'array' or jsonb_array_length(p_layout) not between 1 and 210 then raise exception 'The signing layout is not valid' using errcode = '22023'; end if;
 for f in select * from jsonb_array_elements(p_layout) loop
  v_type := f->>'type';
  if v_type = 'choice' then continue; end if;
  v_auto := hr.sign_auto_key(f->>'label');
  if not (v_type in ('initials', 'signature', 'date')
      or (v_type = 'checkbox' and v_auto in ('offer_accepted', 'payment_made')) or (v_type = 'text' and v_auto = 'payment_date'))
   or coalesce((f->>'page')::integer, 0) not between 1 and 200
   or (f->>'x')::numeric not between 0 and 1 or (f->>'y')::numeric not between 0 and 1 or (f->>'w')::numeric not between 0.005 and 1 or (f->>'h')::numeric not between 0.005 and 1
   or (f->>'x')::numeric + (f->>'w')::numeric > 1.0001 or (f->>'y')::numeric + (f->>'h')::numeric > 1.0001 then
   raise exception 'The signing layout is not valid' using errcode = '22023';
  end if;
  v_out := v_out || jsonb_build_object('type', v_type, 'page', (f->>'page')::integer, 'x', round((f->>'x')::numeric, 5), 'y', round((f->>'y')::numeric, 5),
   'w', round((f->>'w')::numeric, 5), 'h', round((f->>'h')::numeric, 5), 'label', left(coalesce(f->>'label', ''), 120));
 end loop;
 if not exists (select 1 from jsonb_array_elements(v_out) x where x->>'type' = 'signature') then raise exception 'The signing layout has no signature' using errcode = '22023'; end if;
 if not exists (select 1 from jsonb_array_elements(v_out) x where x->>'type' in ('checkbox', 'text')) and jsonb_typeof(l.sign_layout) = 'array' then
  v_out := v_out || coalesce((select jsonb_agg(x) from jsonb_array_elements(l.sign_layout) x where x->>'type' in ('checkbox', 'text')), '[]'::jsonb);
 end if;
 update public.enrollment_offer_letters set sign_layout = v_out where id = l.id;
 return jsonb_build_object('fields', jsonb_array_length(v_out));
end $$;

-- An offer letter not signed yet loses a YES / NO answer from its saved layout and from a signing request not signed yet (none on hosted
-- today); a signed letter keeps its fields and recorded answer.
update public.enrollment_offer_letters l set sign_layout = (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(l.sign_layout) x where x->>'type' <> 'choice')
 where l.signed_at is null and l.accepted_at is null and jsonb_typeof(l.sign_layout) = 'array' and l.sign_layout @> '[{"type":"choice"}]';
delete from hr.sign_fields f using hr.sign_requests q
 where f.request_id = q.id and f.type = 'choice' and q.offer_letter_id is not null and q.state not in ('signed', 'void', 'declined', 'expired')
   and coalesce(f.value, '') = '';

-- The active offer letter template(s): a new version without the "elect to pay more" wording (Section 6, the acceptance bullet and the
-- YES / NO line of the signature block). The previous versions stay in hr.sign_template_versions.
do $$
declare t hr.sign_templates; v_body text;
begin
 for t in select * from hr.sign_templates x where x.category = 'student_offer_letter' and x.deleted_at is null and x.body_html ~* 'elect\s+to\s+pay\s+more' for update loop
  -- Whole paragraphs where the sentence is one (the hosted template), else the sentence itself (older markup with spans and line breaks).
  v_body := regexp_replace(t.body_html, '<p>[^<]*right to elect to pay more than[^<]*</p>', '', 'gi');
  v_body := regexp_replace(v_body, 'Students do have the right to elect to pay more than[^<.]*\.(\s*<br\s*/?>)?', '', 'gi');
  v_body := regexp_replace(v_body, 'I have included my required pre-paid deposit and I am aware that I may elect to pay more as the pre-paid deposit and must indicate such in the signature block of this agreement\.?',
    'I will pay the initial deposit stated in this agreement as my required pre-paid deposit.', 'gi');
  v_body := regexp_replace(v_body, '<p>\s*<strong>\s*I elect to pay more than[^<]*</strong>[^<]*</p>', '', 'gi');
  v_body := regexp_replace(v_body, '<strong>\s*I elect to pay more than[^<]*</strong>', '', 'gi');
  if v_body ~* 'elect\s+to\s+pay\s+more' then raise exception 'The template "%" still has "elect to pay more" wording', t.name; end if;
  update hr.sign_templates set body_html = v_body, version = version + 1, updated_at = now() where id = t.id returning * into t;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) values (t.id, t.version, to_jsonb(t), null);
 end loop;
end $$;
