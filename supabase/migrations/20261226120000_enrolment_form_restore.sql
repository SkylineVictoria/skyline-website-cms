-- ENROLMENT-FORM-LOOK (owner 2026-12-24): an earlier version of the enrolment form can be brought back, whole.
-- 1. The enrolment form has no signer roles (the student signs in the application), but every save gives it the default role "signer1", and
--    the in-use check then refused any earlier version without it. A signer role no longer counts for the enrolment form; its signatures and
--    declarations ({{application.signatures}}, {{application.declarations}}) are still kept.
-- 2. Restore also brings back the later-page header and the letterhead switch of that version.
-- 3. An application prints the whole version it was started on: its header and footer too, not only its wording. A form that is on the shared
--    letterhead still prints the present letterhead, as before.
-- No AVETMISS value is read or written. rules-register: ENROLMENT-FORM-LOOK
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('hr.sign_template_needs(hr.sign_templates)'::regprocedure), chr(13), '');
  -- rule-policy: technical enrolment-form-look 2026-12-24 owner (ENROLMENT-FORM-LOOK): the enrolment form has no signer roles; its signatures and declarations stay needed; no configurable value.
  n := replace(v, 'where coalesce((r->>''required'')::boolean, true) and', 'where t.category is distinct from ''application_form'' and coalesce((r->>''required'')::boolean, true) and');
  if n = v then raise exception 'anchor: needs'; end if; execute n;

  v := replace(pg_get_functiondef('public.signing_admin(text,uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'update hr.sign_templates set header_html = v_snapshot->>''header_html'', footer_html = v_snapshot->>''footer_html'',',
    'update hr.sign_templates set header_html = v_snapshot->>''header_html'', footer_html = v_snapshot->>''footer_html'', header_later_html = v_snapshot->>''header_later_html'',' || chr(10)
    || '   use_letterhead = coalesce((v_snapshot->>''use_letterhead'')::boolean, false),');
  if n = v then raise exception 'anchor: restore'; end if; execute n;

  v := replace(pg_get_functiondef('skyline_private.application_form_parts(uuid)'::regprocedure), chr(13), '');
  n := replace(v, '''header_html'', t.header_html,', '''header_html'', case when v_snap is null or t.use_letterhead then t.header_html else v_snap->>''header_html'' end,');
  if n = v then raise exception 'anchor: header'; end if; v := n;
  n := replace(v, '''header_later_html'', t.header_later_html,', '''header_later_html'', case when v_snap is null or t.use_letterhead then t.header_later_html else v_snap->>''header_later_html'' end,');
  if n = v then raise exception 'anchor: later header'; end if; v := n;
  n := replace(v, '''footer_html'', t.footer_html)', '''footer_html'', case when v_snap is null or t.use_letterhead then t.footer_html else v_snap->>''footer_html'' end)');
  if n = v then raise exception 'anchor: footer'; end if; execute n;
end $$;
commit;
