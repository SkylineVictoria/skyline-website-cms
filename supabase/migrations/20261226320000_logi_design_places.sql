-- LOGI-DESIGN-PLACES (owner 2026-12-25: "Add logo design sign on all screen and allow it to be control by login if admin want make it
-- for all places where designing is happening" -> A): every screen where a design is made shows a "Design with Logi" sign; an Admin
-- turns Logi design on or off for each place on Settings & Policies › Business rules. All start on (the behaviour already released).
-- Display settings only: they change no data and no other rule.
do $$
begin
  -- rule-policy: business logi-design-places 2026-12-25 owner (LOGI-DESIGN-PLACES): Logi design in Document Studio's AI Design Assistant.
  perform public.business_rule_add_setting('design.logi_studio_assistant', 'Design with Logi in Document Studio''s AI Design Assistant', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, the AI Design Assistant in Document Studio shows the "Design with Logi" sign and Logi opens beside it as the designer. When off, the assistant still works from its quick choices.');
  -- rule-policy: business logi-design-places 2026-12-25 owner (LOGI-DESIGN-PLACES): Logi design on the Pick a design step of a new document version.
  perform public.business_rule_add_setting('design.logi_new_version', 'Design with Logi when making a new document version', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, the Pick a design step of New version shows the "Design with Logi" sign: each message to Logi makes three designs, or changes the design you picked. When off, only the ready-made designs are offered.');
  -- rule-policy: business logi-design-places 2026-12-25 owner (LOGI-DESIGN-PLACES): Logi design in the document template editor.
  perform public.business_rule_add_setting('design.logi_document_editor', 'Design with Logi in the document template editor', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, editing a written document (Documents & Signatures) shows the "Design with Logi" sign: Logi changes the layout of the text as you ask and keeps every detail and variable; you check it and save as usual.');
  -- rule-policy: business logi-design-places 2026-12-25 owner (LOGI-DESIGN-PLACES): Logi design in Document Studio's template editor.
  perform public.business_rule_add_setting('design.logi_studio_template', 'Design with Logi in Document Studio''s template editor', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, the email text and block text of a Document Studio template show the "Design with Logi" sign: Logi changes the layout of that text as you ask and keeps every detail and variable.');
end $$;
