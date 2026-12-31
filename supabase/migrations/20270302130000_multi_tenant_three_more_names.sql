-- MULTI-TENANT: three sentences still said SLIT at every RTO: the email that gives an auditor read-only access, the refusal of a letter question
-- for the wrong person, and the refusal when a required office question is unanswered. They now use the RTO's own short name.
-- rules-register: none wording only
do $m$
declare r record; src text; n integer;
begin
  for r in select v.fn, array_agg(v.a order by v.a) a, array_agg(v.b order by v.a) b from (values
    ('public.compliance_auditor_create', $a$format(E'Hello %s,\n\nSLIT has given you$a$, $b$format(tenancy.words(E'Hello %s,\n\nSLIT has given you$b$),
    ('public.compliance_auditor_create', $a$This is an automated message from Skyline.',$a$, $b$This is an automated message from Skyline.'),$b$),
    ('hr.document_form_clean', $a$raise exception '"%" is answered by SLIT staff', v_label using$a$, $b$raise exception '%', format(tenancy.words('"%s" is answered by SLIT staff'), v_label) using$b$),
    ('skyline_private.application_staff_answers_guard', $a$raise exception 'Answer "%" under "For SLIT to fill in" on the application first.', f->>'label' using$a$,
      $b$raise exception '%', format(tenancy.words('Answer "%s" under "For SLIT to fill in" on the application first.'), f->>'label') using$b$)) v(fn, a, b) group by v.fn loop
    src := pg_get_functiondef(r.fn::regproc);
    for i in 1 .. cardinality(r.a) loop
      n := (length(src) - length(replace(src, r.a[i], ''))) / length(r.a[i]);
      if n <> 1 then raise exception 'MULTI-TENANT: % has % copies of the sentence', r.fn, n; end if;
      src := replace(src, r.a[i], r.b[i]);
    end loop;
    execute src;
  end loop;
end $m$;
select tenancy.hand_over();
