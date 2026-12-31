-- MULTI-TENANT: at a web address that is unknown or belongs to a suspended RTO, no text names the first RTO: it says "this organisation".
-- The sample student number in each RTO's list of letter details uses that RTO's own letters.
-- rules-register: none corrected wording only, no rule changes
create or replace function tenancy.words(p_text text)
 returns text
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare t public.tenants;
begin
  if p_text is null or p_text !~ 'SLIT|Skyline Institute|slit\.edu\.au|\mSK0\d{5,}\M' then return p_text; end if;
  select * into t from public.tenants where id = tenancy.ctx();
  if t.is_founding then return p_text; end if;
  if t.id is null then
    -- no RTO known: work of the database itself keeps the text; a request that came to a web address gets words that name nobody
    if tenancy.request_host() is null then return p_text; end if;
    t.name := 'this organisation'; t.short_name := t.name; t.number_prefix := 'RTO';
  end if;
  p_text := regexp_replace(p_text, '(https?://)?(www\.)?slit\.edu\.au(?=[/?#])', coalesce(nullif(t.website, ''), 'https://' || coalesce(nullif(t.email_domain, ''), 'invalid')), 'g');
  p_text := replace(p_text, 'https://slit.edu.au', coalesce(nullif(t.website, ''), ''));
  p_text := replace(p_text, 'slit.edu.au', coalesce(nullif(t.email_domain, ''), 'invalid'));
  p_text := regexp_replace(p_text, 'Skyline Institute( of Technology)?', t.name, 'g');
  p_text := regexp_replace(p_text, '\mSLIT(?=-)', t.number_prefix, 'g');
  p_text := regexp_replace(p_text, '\mSK(?=0\d{5,}\M)', left(regexp_replace(upper(t.number_prefix), '[^A-Z0-9]', '', 'g'), 3), 'g');
  return regexp_replace(p_text, '\mSLIT\M', t.short_name, 'g');
end $function$;

update public.letter_variables v set sample = regexp_replace(v.sample, '^SK(?=0\d{5,}$)', left(regexp_replace(upper(t.number_prefix), '[^A-Z0-9]', '', 'g'), 3))
  from public.tenants t where t.id = v.tenant_id and not t.is_founding and v.sample ~ '^SK0\d{5,}$';
select tenancy.hand_over();
