-- SCHOLARSHIP-AWARD-LETTER (owner 2026-12-18): SLIT's Scholarship Award Letter ("Scholarship Letter blank template.pdf", Version JAN 2026)
-- as a document template (category scholarship_letter, like the offer letter): SLIT's header as the default offer letter prints it (logo
-- and institute details from the settings; the standard header without one; the active letterhead when one is switched on), the PDF's wording unchanged, and the
-- footer "SCHOLARSHIP LETTER · Version JAN 2026" with the legal name and ABN. Every student value is a variable, filled automatically:
-- letter date (the approval date), student full name (twice), student ID, date of birth, address (one line), qualification (code and
-- title) and the scholarship amount (AUD $1,500.00). Signed by "Admissions Team"; no signature is collected.
-- When the CEO approves a payment plan change of type Scholarship (a draft plan's activation or a live plan's change), the amount (the
-- signed offer's tuition less the approved plan total) is recorded as an applied scholarship from the plan (payment_scholarships.source
-- 'plan', never counted again in the plan's totals), and the existing letter pipeline makes the letter once, stores it in the
-- Qualification's documents and emails it to the student once (document-signing scholarship_letter, notification-delivery). A rejected
-- change makes no letter. Admins download or re-send it from the student's Payments tab (the scholarship list), as for other scholarships.
-- No AVETMISS data. No scheduled job (the letter call is made when the approval lands).
-- rule-policy: technical scholarship-award-letter 2026-12-18 owner (SCHOLARSHIP-AWARD-LETTER): a CEO-approved plan scholarship gets one letter, stored and emailed once; no configurable value.
-- rules-register: SCHOLARSHIP-AWARD-LETTER

-- 1. A scholarship recorded from an approved plan change (its reduction is already in the plan: never applied or counted twice).
alter table public.payment_scholarships add column if not exists source text not null default 'scholarship';
alter table public.payment_scholarships add column if not exists plan_variation_id uuid references public.payment_plan_variations(id) on delete set null;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'payment_scholarships_source_check') then
    alter table public.payment_scholarships add constraint payment_scholarships_source_check check (source in ('scholarship', 'plan'));
  end if;
end $c$;
comment on column public.payment_scholarships.source is 'SCHOLARSHIP-AWARD-LETTER: scholarship (asked for with Add scholarship) or plan (a CEO-approved plan change of type Scholarship; already in the plan total).';

create or replace function public.payment_scholarship_total(p_plan uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(x.amount_cents), 0)::bigint from public.payment_scholarships x where x.plan_id = p_plan and x.status = 'applied' and x.source = 'scholarship';
$$;

/** The letter of a CEO-approved plan scholarship: the signed offer's tuition less the plan total, recorded once per approval, then the letter is asked for. */
create or replace function public.payment_plan_scholarship_letter(p_plan uuid, p_reason text, p_variation uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; v_loo bigint; v_amount bigint; v_id uuid;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  if p_variation is not null and exists (select 1 from public.payment_scholarships x where x.plan_variation_id = p_variation) then return null; end if;
  v_loo := nullif(public.payment_loo_tuition(pl.intake_enrolment_id)->>'cents', '')::bigint;
  v_amount := coalesce(v_loo, 0) - coalesce(pl.total_cents, 0);
  if v_loo is null or v_amount <= 0 then return null; end if;
  insert into public.payment_scholarships(plan_id, enrolment_id, student_id, name, type, basis, amount_cents, reason, status, result, total_before_cents, total_after_cents,
    requested_by_name, submitted_at, decided_at, applied_at, source, plan_variation_id)
  values (pl.id, pl.intake_enrolment_id, pl.student_id, 'Scholarship', 'other', 'amount', v_amount,
    left(coalesce(nullif(btrim(p_reason), ''), 'Scholarship approved by the CEO on the payment plan'), 2000), 'applied', jsonb_build_object('rows', '[]'::jsonb), v_loo, pl.total_cents,
    'Payment plan (CEO approval)', now(), now(), now(), 'plan', p_variation)
  returning id into v_id;
  begin
    perform public.payment_scholarship_letter_queue(v_id);
  exception when others then
    update public.payment_scholarships set letter_error = left('The letter was not asked for: ' || sqlerrm, 500) where id = v_id;
  end;
  return v_id;
end $$;
revoke all on function public.payment_plan_scholarship_letter(uuid, text, uuid) from public, anon, authenticated;

-- A live plan's change of type Scholarship, applied after the CEO approved it.
create or replace function public.payment_plan_variation_scholarship_letter() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.payment_plan_scholarship_letter(new.plan_id, new.reason, new.id);
  return null;
end $$;
drop trigger if exists payment_plan_variation_scholarship_letter on public.payment_plan_variations;
create trigger payment_plan_variation_scholarship_letter after update of status on public.payment_plan_variations
  for each row when (new.status = 'applied' and old.status is distinct from 'applied' and new.change_type = 'scholarship')
  execute function public.payment_plan_variation_scholarship_letter();

-- A draft plan activated by the CEO's approval of a Scholarship (the latest activation request named that type).
create or replace function public.payment_plan_activation_scholarship_letter() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.payment_plan_audit;
begin
  select * into a from public.payment_plan_audit x where x.plan_id = new.id and x.action = 'activation_requested' order by x.at desc, x.id desc limit 1;
  if a.plan_id is null or coalesce(a.detail->>'type', '') <> 'scholarship' then return null; end if;
  perform public.payment_plan_scholarship_letter(new.id, a.reason, null);
  return null;
end $$;
drop trigger if exists payment_plan_activation_scholarship_letter on public.student_payment_plans;
create trigger payment_plan_activation_scholarship_letter after update of status on public.student_payment_plans
  for each row when (old.status = 'draft' and new.status in ('active', 'awaiting_signature'))
  execute function public.payment_plan_activation_scholarship_letter();

-- 2. The letter's date of birth and address (one line) from the student record when the application gives none.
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
select pg_temp.patch_fn('public.payment_scholarship_letter_data(uuid)'::regprocedure, array[
  '  v := v || jsonb_build_object(' || chr(10) || '    ''scholarship.name'',',
  '  -- SCHOLARSHIP-AWARD-LETTER: date of birth and address from the student record when the application gives none' || chr(10)
    || '  if coalesce(v->''student.dob''->>''value'', '''') = '''' and coalesce(s.date_of_birth::text, s.details->>''dob'', '''') <> '''' then' || chr(10)
    || '    v := v || jsonb_build_object(''student.dob'', jsonb_build_object(''value'', to_char(coalesce(s.date_of_birth, (s.details->>''dob'')::date), ''DD/MM/YYYY''), ''raw'', coalesce(s.date_of_birth, (s.details->>''dob'')::date)::text, ''source'', ''Student record'', ''missing'', false));' || chr(10)
    || '  end if;' || chr(10)
    || '  if coalesce(v->''student.address''->>''value'', '''') = '''' and coalesce(btrim(s.details->>''au_street''), '''') <> '''' then' || chr(10)
    || '    v := v || jsonb_build_object(''student.address'', jsonb_build_object(''value'', concat_ws('', '', nullif(btrim(s.details->>''au_street''), ''''), nullif(btrim(s.details->>''au_line2''), ''''),' || chr(10)
    || '      nullif(btrim(concat_ws('' '', nullif(btrim(s.details->>''au_suburb''), ''''), nullif(btrim(s.details->>''au_state''), ''''), nullif(btrim(s.details->>''au_zip''), ''''))), '''')), ''source'', ''Student record'', ''missing'', false));' || chr(10)
    || '  end if;' || chr(10) || '  v := v || jsonb_build_object(' || chr(10) || '    ''scholarship.name'',', '1']);

-- With a letterhead switched on, the scholarship letter's footer keeps "Version JAN 2026" (its footer has no separators to read it from).
select pg_temp.patch_fn('hr.letterhead_fill(hr.sign_templates)'::regprocedure, array[
  '''Version 1.0'');', 'case when t.category = ''scholarship_letter'' then ''Version JAN 2026'' else ''Version 1.0'' end);', '1']);

-- 3. The template (the PDF's wording; values as variables).
do $tpl$
declare
  v_admin uuid; t hr.sign_templates; v_header text; v_header_later text;
  p text := '<p style="margin-bottom:11pt"><span style="font-size:10pt">';
  q text := '</span></p>';
  v_body text;
begin
  if exists (select 1 from hr.sign_templates where category = 'scholarship_letter' and name = 'SLIT Scholarship Award Letter' and deleted_at is null) then return; end if;
  select c.auth_user_id into v_admin from public.cms_users c where c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null order by c.created_at, c.id limit 1;
  if v_admin is null then select created_by into v_admin from hr.sign_templates where deleted_at is null order by created_at limit 1; end if;
  if v_admin is null then raise notice 'No admin: the scholarship letter template was not installed'; return; end if;
  -- SLIT's letter header as the offer letter prints it (logo and institute details from the settings); the standard header without one.
  select nullif(o.header_html, ''), nullif(o.header_later_html, '') into v_header, v_header_later from hr.sign_templates o
   where o.category = 'student_offer_letter' and o.is_default and o.status = 'active' and o.deleted_at is null order by o.updated_at desc limit 1;
  v_body := '<p style="text-align:center;margin-bottom:12pt"><strong><u><span style="font-size:12pt">SCHOLARSHIP AWARD LETTER</span></u></strong></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>'
    || p || 'Date: {{scholarship.approved_on}}' || q
    || p || '<strong>Student Details:</strong>' || q
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Student Name: {{student.full_name}}</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Student ID: {{scholarship.student_number}}</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Date of Birth: {{student.dob}}</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Address: {{student.address}}</span></p>'
    || p || 'Qualification: {{course.code_and_name}}' || q
    || p || '<strong>To Whom It May Concern,</strong>' || q
    || p || 'This letter confirms that {{student.full_name}} is currently enrolled as a <strong>full-time student</strong> at <strong>SKYLINE INSTITUTE OF TECHNOLOGY (SLIT)</strong>.' || q
    || p || 'Skyline Institute of Technology is pleased to confirm that the student has been granted a scholarship under the Institute''s approved scholarship arrangements.' || q
    || p || 'The scholarship is applied towards the student''s tuition fees only and covers an amount of AUD {{scholarship.amount}} for the qualification stated above. This scholarship does not apply to application fees, material fees or any other charges.' || q
    || p || 'This scholarship is non-transferable and is strictly limited to the qualification stated above. It cannot be applied to any other qualification, course, or unit and cannot be transferred, assigned or extended to any other person under any circumstances.' || q
    || p || 'This scholarship has no cash value and cannot be redeemed, refunded, exchanged or converted into cash or any other form of financial benefit or reward. No cashback, credit or alternative compensation applies in relation to this scholarship.' || q
    || p || 'This scholarship is conditional upon the student maintaining ongoing enrolment and compliance with Institute policies, including but not limited to attendance, academic progress, assessment participation and fee obligations. Skyline Institute of Technology reserves the right to review, suspend or withdraw the scholarship in accordance with applicable policies.' || q
    || p || 'This letter is issued at the student''s request for official confirmation of scholarship status and may be used for record or verification purposes only.' || q
    || p || 'Should you require any further information, please do not hesitate to contact the Institute on <span style="color:#1d4ed8">+61 03 9125 1661</span>.' || q
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Sincerely,</span></p>'
    || p || 'Admissions Team' || q
    || p || 'Skyline Institute of Technology (SLIT)' || q;
  insert into hr.sign_templates(name, title, body, body_html, created_by, kind, audience, category, status, version, is_default, use_letterhead, header_html, header_later_html, footer_html)
  values ('SLIT Scholarship Award Letter', 'Scholarship Award Letter', 'Scholarship Award Letter', v_body, v_admin, 'text', 'student', 'scholarship_letter', 'active', 1, false, true,
    coalesce(v_header, public.letter_standard_header()), v_header_later,
    '<table style="border:none;width:100%"><tr><td style="width:50%;text-align:right;padding-right:24pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">SCHOLARSHIP LETTER</span></p></td>'
      || '<td style="width:50%;text-align:left;padding-left:24pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">Version JAN 2026</span></p></td></tr></table>'
      || '<table style="border:none;width:100%"><tr><td style="width:80%;text-align:right;padding-right:12pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">{{institute.legal_name}}</span></p></td>'
      || '<td style="width:20%;text-align:left;padding-left:4pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">ABN: {{institute.abn}}</span></p></td></tr></table>')
  returning * into t;
  update hr.sign_templates set is_default = false where category = 'scholarship_letter' and id <> t.id and is_default;
  update hr.sign_templates set is_default = true where id = t.id;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) select t.id, 1, to_jsonb(x), v_admin from hr.sign_templates x where x.id = t.id;
end $tpl$;
