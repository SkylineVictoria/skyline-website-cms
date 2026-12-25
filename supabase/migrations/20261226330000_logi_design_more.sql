-- LOGI-DESIGN-MORE (owner 2026-12-25: "Add Logi to letterhead designer and flyers certificates and also all screens on designer"): four more
-- places with the "Design with Logi" sign, each switched on or off by an Admin on Settings & Policies › Business rules. All start on.
-- Display settings only: they change no data and no other rule.
do $$
begin
  -- rule-policy: business logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design in the Letterhead designer.
  perform public.business_rule_add_setting('design.logi_letterhead', 'Design with Logi in the Letterhead designer', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, the Letterhead designer shows the "Design with Logi" sign: Logi adds a new letterhead from your message, checked against every letterhead rule; nothing is applied until you choose it.');
  -- rule-policy: business logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design of course flyer templates.
  perform public.business_rule_add_setting('design.logi_flyer', 'Design with Logi for course flyers', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, a course''s Flyer drawer shows the "Design with Logi" sign: Logi changes the template''s layout, colours, tagline and sections from your message; Save the template to keep it.');
  -- rule-policy: business logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design of certificate templates.
  perform public.business_rule_add_setting('design.logi_certificate', 'Design with Logi for certificate templates', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, a certificate design shows the "Design with Logi" sign: Logi changes its look (layout, colours, logo, QR code, contact line), never its wording, signer or signature; Save keeps it.');
  -- rule-policy: business logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design in Document Studio's part editors.
  perform public.business_rule_add_setting('design.logi_studio_content', 'Design with Logi in Document Studio''s part editors', 'Documents & Signatures', 'documents/design', 'design', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, the editor of a Document Studio part with text (header, footer, wording, clause and the like) shows the "Design with Logi" sign: Logi changes the layout of the text and keeps every detail and variable; save as usual.');
end $$;
