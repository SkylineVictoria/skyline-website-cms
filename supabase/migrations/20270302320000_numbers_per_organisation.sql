-- MULTI-TENANT (owner 2026-12-31): letter, certificate and credit note numbers, and the bank references of commission payments, are counted and typed by
-- each organisation on its own. The "no duplicates" rule on them still covered all organisations together: the first letter of a second organisation
-- (SL-2027-00001) was refused because the founding one already had that number, and two organisations with the same certificate or credit note format,
-- or the same bank reference, would have been refused too. So would the import of a note or document from a second organisation's own aXcelerate account,
-- where the contact numbers start again. The six tables now carry their organisation, and no number repeats within one organisation.
-- rules-register: MULTI-TENANT
-- rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): a number is unique within its organisation; no configurable value.
do $do$
declare r record;
begin
  for r in select * from (values
      ('public.student_letter_requests', 'public.enrollment_students', 'student_id'),
      ('public.course_completions', 'public.cms_courses', 'course_id'),
      ('public.finance_credit_notes', 'public.student_invoices', 'invoice_id'),
      ('public.acm_payment_attempts', 'public.acm_bank_accounts', 'bank_account_id'),
      ('public.student_external_documents', 'public.enrollment_students', 'student_id'),
      ('public.student_external_notes', 'public.enrollment_students', 'student_id')) x(tbl, parent, col) loop
    execute format('alter table %s add column if not exists tenant_id uuid', r.tbl);
    execute format('comment on column %s.tenant_id is %L', r.tbl, 'The organisation the record belongs to (MULTI-TENANT); taken from its parent, never from the browser.');
    set local session_replication_role = replica; -- finished records are only told whose they are; nothing else of them changes
    execute format('update %s t set tenant_id = tenancy.owner_of(%L, ''id'', t.%I::text) where tenant_id is null', r.tbl, r.parent, r.col);
    set local session_replication_role = origin;
    update tenancy.tables set kind = 'owned', owner_column = 'tenant_id', parent_table = null, parent_column = null, parent_key = null, reason = 'Its numbers or outside references are kept per organisation' where table_name = r.tbl;
    perform tenancy.attach(r.tbl); perform tenancy.protect(r.tbl);
  end loop;
end $do$;

alter table public.student_letter_requests drop constraint if exists student_letter_requests_letter_no_key;
create unique index if not exists student_letter_requests_letter_no_key on public.student_letter_requests (tenant_id, letter_no);
alter table public.course_completions drop constraint if exists course_completions_certificate_no_key;
create unique index if not exists course_completions_certificate_no_key on public.course_completions (tenant_id, certificate_no);
alter table public.finance_credit_notes drop constraint if exists finance_credit_notes_number_key;
create unique index if not exists finance_credit_notes_number_key on public.finance_credit_notes (tenant_id, number);
drop index if exists public.acm_payment_attempts_ref_uq;
create unique index acm_payment_attempts_ref_uq on public.acm_payment_attempts (tenant_id, lower(bank_reference)) where bank_reference is not null and status <> 'failed';
alter table public.student_external_documents drop constraint if exists student_external_documents_source_key_key;
create unique index if not exists student_external_documents_source_key_key on public.student_external_documents (tenant_id, source_key);
alter table public.student_external_notes drop constraint if exists student_external_notes_source_key_key;
create unique index if not exists student_external_notes_source_key_key on public.student_external_notes (tenant_id, source_key);

do $do$
declare f text; d text;
begin
  foreach f in array array['axcelerate_import_document','axcelerate_student_extras'] loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if position('on conflict (tenant_id, source_key)' in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, 'on conflict (source_key)', ''))) / length('on conflict (source_key)') <> 1 then raise exception 'MULTI-TENANT: % is not as expected', f; end if;
    execute replace(d, 'on conflict (source_key)', 'on conflict (tenant_id, source_key)');
  end loop;
end $do$;

-- Words that named Melbourne for every organisation: the time in induction reminders, a holiday note, and a ready-made topic of the Social library.
do $do$
declare r record; d text;
begin
  for r in select * from (values
      ('skyline_private', 'induction_reminder_render', ' (Melbourne time)'';', ' ('' || replace(split_part(tenancy.zone(), ''/'', 2), ''_'', '' '') || '' time)'';'),
      ('public', 'hr_holiday_sync_finish', 'once Victoria declares the day', 'once the State declares the day'),
      ('public', 'social_library_get', '''Life in Melbourne''', 'case when exists (select 1 from public.tenants f where f.id = v_t and f.is_founding) then ''Life in Melbourne'' else ''Student life'' end')) x(s, f, old, new) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = r.s::regnamespace and p.proname = r.f;
    if (length(d) - length(replace(d, r.old, ''))) / length(r.old) <> 1 then
      if position(r.new in d) > 0 then continue; end if;
      raise exception 'MULTI-TENANT: % is not as expected', r.f;
    end if;
    execute replace(d, r.old, r.new);
  end loop;
end $do$;
update public.social_topics t set name = 'Student life' from public.tenants o where o.id = t.tenant_id and not o.is_founding and t.name = 'Life in Melbourne'
  and not exists (select 1 from public.social_topics x where x.tenant_id = t.tenant_id and x.name = 'Student life');

-- A new invoice or payment could only be linked to a course that already had a payment: every course of the organisation is offered now.
do $do$
declare d text;
begin
  select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'finance_payments_options';
  if position('allCourses' in d) = 0 then
    if (length(d) - length(replace(d, '  ''agencies'', coalesce(', ''))) / length('  ''agencies'', coalesce(') <> 1 then raise exception 'MULTI-TENANT: finance_payments_options is not as expected'; end if;
    execute replace(d, '  ''agencies'', coalesce(', '  ''allCourses'', coalesce((select jsonb_agg(jsonb_build_object(''id'', c.id, ''code'', c.code, ''title'', c.name) order by c.code) from public.cms_courses c where c.archived_at is null), ''[]''::jsonb),
  ''agencies'', coalesce(');
  end if;
end $do$;

select tenancy.hand_over();
