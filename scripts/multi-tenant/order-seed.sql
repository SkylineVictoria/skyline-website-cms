-- Made-up rows for the order test (scripts/multi-tenant/order-test.mjs): two rows in every table main has, each linked to a real parent row, none naming
-- an organisation. For a throwaway local lab only: it refuses a database that is on Supabase's servers.
do $guard$ begin
  if (select system_identifier from pg_control_system()) in (7692130048193495360, 7721814161810208152) then raise exception 'REFUSED: this is a hosted project, not a lab'; end if;
end $guard$;
create schema if not exists zz_order;
create table zz_order.seeded(table_name text primary key, rows integer not null default 0, problem text);
create function zz_order.value(p_type oid, p_typtype "char", n integer, p_try integer) returns text language plpgsql as $$
declare t text := p_type::regtype::text;
  words text[] := array['ZZ made-up ' || n, 'zz-made-up-' || n, 'zz' || n || '@blackhole.postmarkapp.com', 'https://www.example.gov.au/zz' || n, repeat(n::text, 64), '0' || n, 'ZZ' || n, '+6140000000' || n, '#11223' || n, '2026-01-0' || n,
    'ABC1230' || n, 'zz_' || n, '300' || n, 'AU', repeat('a', 63) || n, '12:3' || n, 'zz/' || n || '.pdf', '02-1' || n, 'VIC', '1.' || n, '5182475355' || n, 'image/png', repeat('ZZ made-up text ', 4) || n, '/zz/' || n, repeat('b', 31) || n, 'A', 'ZZABCD23EF', repeat('c',40)||n];
begin
  if p_typtype = 'e' then return (select enumlabel from pg_enum where enumtypid = p_type order by enumsortorder limit 1); end if;
  if t like '%[]' then return '{}'; end if;
  return case
    when t in ('text', 'character varying', 'citext', 'character', '"char"') then words[1 + (p_try % array_length(words, 1))]
    when t = 'uuid' then gen_random_uuid()::text
    when t in ('smallint', 'integer', 'bigint', 'numeric', 'real', 'double precision') then (array[n, 0, 100, 2026, 30, 1000 + n, 5, 14, 60])[1 + (p_try % 9)]::text
    when t = 'boolean' then (p_try % 2 = 0)::text
    when t = 'date' then (date '2026-01-05' + n * 7 + (p_try % 3))::text
    when t like 'timestamp%' then (timestamptz '2026-01-05 10:00+11' + make_interval(days => n + p_try % 3))::text
    when t like 'time%' then (time '09:00' + make_interval(hours => n + p_try % 3))::text
    when t in ('jsonb', 'json') then (array['{}', '[]', '{"zz": true}', '"zz"', '1', '[{"zz": 1}]'])[1 + (p_try % 6)]
    when t = 'interval' then '1 day' when t = 'bytea' then '\x' || repeat('ab', 32) when t = 'inet' then '192.0.2.' || n
    when t = 'daterange' then format('[2026-0%s-01,2026-0%s-01)', n, n + 1) when t = 'tstzrange' then format('[2026-0%s-01,2026-0%s-01)', n, n + 1) when t = 'tsvector' then 'zz' when t like '%vector%' then null end;
end $$;

-- Values for columns whose rule is stricter than a guess: {n} is the row's number, {ab} its letter, {column} the value of an earlier column of the row.
create table zz_order.hints(table_name text, col text, v text);
insert into zz_order.hints values
  ('hr.att_releases', 'version', '9.9.{n}'),
  ('hr.optional_holiday_rules', 'year', '202{n}'),
  ('hr.sign_templates', 'id', '00000000-0000-4000-8000-0000000000a{n}'),
  ('hr.sign_templates', 'kind', 'text'),
  ('hr.sign_templates', 'body', 'ZZ made-up text'),
  ('hr.sign_requests', 'id', '00000000-0000-4000-8000-0000000000a{n}'),
  ('hr.sign_requests', 'original_path', '00000000-0000-4000-8000-0000000000a{n}/original.pdf'),
  ('hr.sign_requests', 'original_hash', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('hr.sign_requests', 'recipient_email', 'zz{n}@blackhole.postmarkapp.com'),
  ('hr.sign_requests', 'token_hash', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('hr.trainer_invoices', 'storage_path', '{profile_id}/invoices/zz{n}.pdf'),
  ('public.acm_reasons', 'code', 'NC0{n}'),
  ('public.agency_onboarding_blank_cache', 'path', 'templates/00000000-0000-4000-8000-0000000000a{n}/combined-zz.pdf'),
  ('public.application_declaration_texts', 'key', 'usi_permission'),
  ('public.application_induction_submissions', 'signature_png', '\xabababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab'),
  ('public.application_signatures', 'png', 'data:image/png;base64,iVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgo'),
  ('public.application_signed_copies', 'content', '\xabababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab'),
  ('public.asm_attempt_signatures', 'signature_png', 'iVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgo'),
  ('public.asm_pdf_signatures', 'signature_png', 'iVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgo'),
  ('public.asm_saved_signatures', 'signature_png', 'iVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgoiVBORw0KGgo'),
  ('public.asm_evidence_files', 'object_path', '00000000-0000-4000-8000-0000000000a{n}/zz/zz{n}.pdf'),
  ('public.brand_letterheads', 'targets', '{workbooks}'),
  ('public.business_rule_actions', 'branch', 'else'),
  ('public.compliance_auditor_links', 'parts', '{policies}'),
  ('public.compliance_auditor_links', 'token_hash', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('public.compliance_auditor_links', 'email', 'zz{n}@blackhole.postmarkapp.com'),
  ('public.compliance_more_records', 'kind', 'meeting'),
  ('public.compliance_more_records', 'on_date', '2026-01-0{n}'),
  ('public.compliance_more_records', 'attendees', 'ZZ'),
  ('public.compliance_packs', 'areas', '{policies}'),
  ('public.course_master_weeks', 'weekdays', '{1,2}'),
  ('public.timetable_slots', 'days_of_week', '{1,2}'),
  ('public.edge_function_errors', 'status', '500'),
  ('public.friend_confirmations', 'file', '\xabababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab'),
  ('public.induction_sessions', 'starts_at', '2026-01-0{n} 10:00+11'),
  ('public.induction_sessions', 'ends_at', '2026-01-0{n} 12:00+11'),
  ('public.initial_fee_links', 'token', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('public.payment_links', 'token', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('public.integration_event_attempts', 'code', 'zz_code'),
  ('public.integration_logs', 'code', 'zz_code'),
  ('public.letter_variables', 'key', 'zz.made_{ab}'),
  ('public.studio_data_sources', 'key', 'zz.made_{ab}'),
  ('public.lms_practice_questions', 'choices', '["a","b","c","d"]'),
  ('public.lms_practice_questions', 'correct', '1'),
  ('public.notification_sender_domains', 'domain', 'zz{n}.example.test'),
  ('public.omara_agents', 'marn', '000000{n}'),
  ('public.student_disabilities', 'disability_type_code', '1{n}'),
  ('public.student_training_plans', 'units', '[]'),
  ('public.studio_form_live', 'audiences', '{student}'),
  ('public.studio_issued', 'subject_kind', 'manual'),
  ('public.studio_issued', 'file_sha256', '{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('public.studio_issued', 'file_size', '10'),
  ('public.support_cases', 'areas', '{academic}'),
  ('public.support_cases', 'need', 'ZZ made-up need'),
  ('public.unit_completion_exceptions', 'kinds', '{finished_with_missing_dates}'),
  ('public.guest_document_links', 'token_hash', '\x{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}{n}'),
  ('public.asm_pdf_signatures', 'slot', 'pack');
insert into zz_order.hints select 'public.student_prior_education', 'prior_education_code', (select min(c.code) from public.avetmiss_codes c where c.code_set = 'prior_education') where to_regclass('public.avetmiss_codes') is not null;

-- the first word a "one of these" rule on one column allows
create function zz_order.first_allowed(p_table text, p_att smallint) returns text language sql stable as $$
  select (regexp_match(pg_get_constraintdef(q.oid), 'ANY \(+ARRAY\[''([^'']+)''::'))[1] from pg_constraint q
   where q.conrelid = p_table::regclass and q.contype = 'c' and q.conkey = array[p_att] and pg_get_constraintdef(q.oid) ~ 'ANY \(+ARRAY\[' limit 1 $$;

do $seed$
declare r record; c record; pass integer; n integer; cols text; vals text; v text; ok boolean; tries jsonb; k integer; done integer; msg text; con text; lits text[]; parent_missing boolean; progress integer; tc text; hinted boolean; link text;
begin
  set local session_replication_role = replica;
  insert into zz_order.seeded(table_name)
    select s.nspname || '.' || t.relname from pg_class t join pg_namespace s on s.oid = t.relnamespace
     where s.nspname in ('public', 'hr', 'skyline_private', 'integration_private', 'lms_allocation_private') and t.relkind in ('r', 'p') and not t.relispartition
       and not exists (select 1 from pg_depend x where x.objid = t.oid and x.deptype = 'e')
       and t.relname not in ('tenants', 'tenant_domains', 'tenant_memberships', 'agency_tenants', 'agency_tenant_agents', 'platform_admins', 'tenant_ownership_decisions', 'tenant_member_invites', 'tenant_access_audit');
  -- a table that holds one row per organisation gets one row at most
  create temp table one_only on commit drop as select distinct i.indrelid from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0] where i.indisunique and i.indnkeyatts = 1 and a.attname in ('tenant_id', 'rto_id');
  for r in select s.table_name from zz_order.seeded s join one_only o on o.indrelid = s.table_name::regclass loop
    execute format('select least(count(*), 1) from %s', r.table_name) into n;
    update zz_order.seeded set rows = 1 + n, problem = 'one row per organisation' where table_name = r.table_name;
  end loop;
  for pass in 1..14 loop
    progress := 0;
    for r in select * from zz_order.seeded where rows < 2 order by table_name loop
      for n in r.rows + 1 .. 2 loop
        tries := '{}'; ok := false; parent_missing := false;
        for k in 0..70 loop
          cols := null; vals := null;
          for c in
            select a.attname, a.attnum, a.atttypid, a.attnotnull, y.typtype, a.atthasdef, format_type(a.atttypid, a.atttypmod) as ft, a.atttypmod,
                   f.confrelid::regclass::text as parent, fa.attname as pcol, f.confrelid = f.conrelid as own_table, array_length(f.conkey, 1) as width,
                   exists (select 1 from pg_constraint q where q.conrelid = a.attrelid and q.contype in ('p', 'u') and q.conkey = array[a.attnum]) as alone_unique
              from pg_attribute a join pg_type y on y.oid = a.atttypid
              left join lateral (select f.* from pg_constraint f where f.conrelid = a.attrelid and f.contype = 'f' and a.attnum = any (f.conkey) order by array_length(f.conkey, 1) limit 1) f on true
              left join pg_attribute fa on fa.attrelid = f.confrelid and fa.attnum = f.confkey[array_position(f.conkey, a.attnum)]
             where a.attrelid = r.table_name::regclass and a.attnum > 0 and not a.attisdropped and a.attidentity = '' and a.attgenerated = '' order by a.attnum
          loop
            continue when c.attname in ('tenant_id', 'rto_id') and c.atttypid = 'uuid'::regtype; -- hr.xero_* use tenant_id for Xero's own number (text)
            select replace(replace(h.v, '{n}', n::text), '{ab}', case n when 1 then 'a' else 'b' end) into v from zz_order.hints h where h.table_name = r.table_name and h.col = c.attname;
            if v like '%{profile\_id}%' then v := replace(v, '{profile_id}', coalesce(link, '')); end if;
            hinted := v is not null;
            if hinted then null;
            elsif c.parent is not null and c.parent not in ('auth.users', 'tenants', 'public.tenants') and not c.own_table then
              execute format('select %I::text from %s where %I is not null order by md5(%I::text) %s limit 1 offset %s', c.pcol, c.parent, c.pcol, c.pcol, case when n = 1 then 'asc' else 'desc' end, (coalesce((tries ->> c.attname)::integer, 0)) % 3) into v;
              if v is null then if c.attnotnull then parent_missing := true; exit; end if; continue; end if;
              continue when not c.attnotnull and coalesce((tries ->> c.attname)::integer, 0) >= 3; -- an optional link that a check refuses is left out
            elsif tries ? c.attname then
              select array_agg(distinct m[1]) into lits from pg_constraint q, regexp_matches(pg_get_constraintdef(q.oid), '''([^'']{1,60})''::(?:text|character varying|bpchar|date|jsonb)', 'g') m
                where q.conrelid = r.table_name::regclass and q.contype = 'c' and c.attnum = any (q.conkey);
              v := case when lits is not null and (tries ->> c.attname)::integer <= array_length(lits, 1) then lits[(tries ->> c.attname)::integer]
                               else zz_order.value(c.atttypid, c.typtype, n, (tries ->> c.attname)::integer - coalesce(array_length(lits, 1), 0)) end;
            elsif not c.attnotnull or c.atthasdef then continue;
            else
              v := coalesce(zz_order.first_allowed(r.table_name, c.attnum), zz_order.value(c.atttypid, c.typtype, n, 0));
            end if;
            if v is null then continue; end if;
            if c.attname = 'profile_id' then link := v; end if;
            cols := concat_ws(', ', cols, quote_ident(c.attname)); vals := concat_ws(', ', vals, quote_literal(v) || '::' || c.ft);
          end loop;
          exit when parent_missing;
          begin
            if cols is null then execute format('insert into %s default values', r.table_name); else execute format('insert into %s(%s) values (%s)', r.table_name, cols, vals); end if;
            ok := true; exit;
          exception when others then
            get stacked diagnostics msg = message_text, con = constraint_name;
            if sqlstate in ('22P02', '22007', '22001', '22003') then exit when k > 65; tries := coalesce((select jsonb_object_agg(key, value::integer + 1) from jsonb_each_text(tries)), '{}');
            elsif sqlstate in ('23514', '23505', '23P01', '23502') then
              if sqlstate = '23502' then get stacked diagnostics tc = column_name; tries := jsonb_set(tries, array[tc], to_jsonb(coalesce((tries ->> tc)::integer, -1) + 1));
              else
                -- the next candidate for one of the columns the rule reads, in turn
                select a.attname into tc from pg_attribute a left join pg_constraint q on q.conrelid = a.attrelid and q.conname = con left join pg_index i on i.indexrelid = to_regclass(split_part(r.table_name, '.', 1) || '.' || quote_ident(con))
                  where a.attrelid = r.table_name::regclass and a.attnum > 0 and a.attname not in ('tenant_id', 'rto_id') and (a.attnum = any (q.conkey) or a.attnum = any (i.indkey::int2[])) order by coalesce((tries ->> a.attname)::integer, 0), a.attnum limit 1;
                exit when tc is null;
                tries := jsonb_set(tries, array[tc], to_jsonb(coalesce((tries ->> tc)::integer, 0) + 1));
              end if;
            else exit; end if;
          end;
        end loop;
        if ok then update zz_order.seeded set rows = rows + 1, problem = null where table_name = r.table_name; progress := progress + 1;
        else update zz_order.seeded set problem = case when parent_missing then 'no parent row yet' else left(msg, 200) end where table_name = r.table_name; exit; end if;
      end loop;
    end loop;
    exit when progress = 0;
  end loop;
end $seed$;
