-- PRINTED-VERSION (owner 2026-12-24): the version printed in a document's footer is a detail, {{document.version}}, never typed text.
-- The document keeps the detail; the number of the version a letter or form is made from is written in when it is handed out for printing.
-- rules-register: PRINTED-VERSION (fixedRules.ts)
begin;
set local statement_timeout = '60s';

insert into public.letter_variables(key, grp, label, description, source_kind, source_label, source_ref, format, input_type, required, editable_source, aliases, sample, sort)
values ('document.version', 'Page', 'Document version', 'The version of this document the letter is made from (filled by itself)', 'render', 'The document''s own version', 'version', 'text', 'text', false, false, array['document version'], '1.0', 720);

create function hr.document_version_print(p_html text, p_number text) returns text language sql immutable set search_path to '' as $f$
  select regexp_replace(p_html, '\{\{\s*document\.version\s*(\|[^{}]*)?\}\}', p_number, 'gi') $f$;

-- A typed "Version 1.1" (also "Ver. 2", "Version JAN 2026", "v1.2") as the detail; the same rule as _shared/document-version.ts.
create function hr.document_version_detail(p_html text) returns text language sql immutable set search_path to '' as $f$
  select regexp_replace(regexp_replace(p_html,
    '\y((?:version|ver\.?)(?:\s|&nbsp;|:|<[^>]*>)*)(?:\d{1,4}(?:\.\d{1,3}){0,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s|&nbsp;)+\d{4})(?!\d)', '\1{{document.version}}', 'gi'),
    '\y(v)\d{1,3}\.\d{1,3}(?!\d)', '\1{{document.version}}', 'gi') $f$;

-- A written document as it prints: every part with its own version number.
create function hr.document_printed(t hr.sign_templates) returns hr.sign_templates language plpgsql immutable set search_path to '' as $f$
-- rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
declare n text := coalesce(t.version_major, t.version, 1) || '.' || coalesce(t.version_minor, 0);
begin
  if t.kind = 'pdf' then return t; end if;
  t.title := hr.document_version_print(t.title, n); t.body_html := hr.document_version_print(t.body_html, n); t.header_html := hr.document_version_print(t.header_html, n);
  t.header_later_html := hr.document_version_print(t.header_later_html, n); t.footer_html := hr.document_version_print(t.footer_html, n);
  return t;
end $f$;
-- The same for a stored version.
create function hr.document_printed(p_snapshot jsonb) returns jsonb language sql immutable set search_path to '' as $f$
  -- rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
  select p_snapshot || coalesce((select jsonb_object_agg(k, hr.document_version_print(p_snapshot->>k, coalesce(p_snapshot->>'version_major', p_snapshot->>'version', '1') || '.' || coalesce(p_snapshot->>'version_minor', '0')))
    from unnest(array['title', 'body_html', 'header_html', 'header_later_html', 'footer_html']) k where p_snapshot->>k is not null), '{}'::jsonb) $f$;
-- The template a letter is made from, as it prints.
create function hr.document_letter(t hr.sign_templates) returns jsonb language sql immutable set search_path to '' as $f$
  select jsonb_build_object('id', p.id, 'title', p.title, 'headerHtml', p.header_html, 'headerLaterHtml', p.header_later_html, 'bodyHtml', p.body_html, 'footerHtml', p.footer_html) from hr.document_printed(t) p $f$;
revoke all on function hr.document_version_print(text, text), hr.document_version_detail(text), hr.document_printed(hr.sign_templates), hr.document_printed(jsonb), hr.document_letter(hr.sign_templates) from public;

do $$
declare
  f text; v text; n text; r record; k integer;
begin
  for r in select * from (values
    -- the detail is never counted: not a new or removed detail, not a need, not a reason for a major version
    ('hr.sign_template_details(hr.sign_templates)', 'and k not in (''else'')', 'and k not in (''else'', ''document.version'')'),
    ('hr.sign_template_needs(hr.sign_templates)', 'where k ~ ''^[a-z][a-z0-9_.#]*$''', 'where k ~ ''^[a-z][a-z0-9_.#]*$'' and k <> ''document.version'''),
    -- the standard footer and the letterhead print the detail
    ('public.letter_standard_footer(text,text)', 'Version Oct 2024', 'Version {{document.version}}'),
    ('hr.letterhead_fill(hr.sign_templates)', '''{{document.version}}'', v_ver)', '''{{document.version}}'', ''Version {{document.version}}'')'),
    -- a version brought back prints its new number
    ('public.signing_admin(text,uuid,jsonb)', 'footer_html = v_snapshot->>''footer_html'', header_later_html', 'footer_html = case when kind = ''pdf'' then v_snapshot->>''footer_html'' else hr.document_version_detail(v_snapshot->>''footer_html'') end, header_later_html'),
    -- printed: letters, the letter shown to staff before it is sent, an issued letter made again, the enrolment form
    ('public.letter_templates()', 'from hr.sign_templates t where', 'from hr.sign_templates t0 cross join lateral hr.document_printed(t0) t where'),
    ('public.application_date_sources(uuid)', 'select * into r from hr.sign_requests where id = l.signing_request_id;', 'v_tpl := hr.document_printed(v_tpl);' || chr(10) || '    select * into r from hr.sign_requests where id = l.signing_request_id;')
  ) x(fn, a, b) loop
    v := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    k := (length(v) - length(replace(v, r.a, ''))) / length(r.a);
    if k <> 1 then raise exception 'anchor % found % times', r.fn, k; end if;
    execute replace(v, r.a, r.b);
  end loop;

  -- the three letter makers hand out the same template object
  for r in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('student_letter_data', 'completion_letter_data', 'payment_scholarship_letter_data') loop
    v := replace(pg_get_functiondef(r.oid), chr(13), '');
    f := '''template'', jsonb_build_object(''id'', t.id, ''title'', t.title, ''headerHtml'', t.header_html, ''headerLaterHtml'', t.header_later_html, ''bodyHtml'', t.body_html, ''footerHtml'', t.footer_html)';
    if (length(v) - length(replace(v, f, ''))) / length(f) <> 1 then raise exception 'anchor letter data %', r.oid::regprocedure; end if;
    execute replace(v, f, '''template'', hr.document_letter(t)');
  end loop;

  -- the enrolment form: the version the application is made from
  v := replace(pg_get_functiondef('skyline_private.application_form_parts(uuid)'::regprocedure), chr(13), '');
  f := '  return jsonb_build_object(''id'', t.id, ''version'',';
  if (length(v) - length(replace(v, f, ''))) / length(f) <> 1 then raise exception 'anchor form parts'; end if;
  n := replace(v, f, '  if v_snap is not null then
    -- rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
    t.version_major := coalesce((v_snap->>''version_major'')::integer, v_version); t.version_minor := coalesce((v_snap->>''version_minor'')::integer, 0);
    -- rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
    v_snap := hr.document_printed(v_snap || jsonb_build_object(''version_major'', t.version_major, ''version_minor'', t.version_minor));
  end if;
  t := hr.document_printed(t);
' || f);
  execute n;
end $$;
notify pgrst, 'reload schema';
commit;
