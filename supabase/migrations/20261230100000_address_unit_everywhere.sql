-- ADDRESS-UNIT-EVERYWHERE (owner 2026-12-30, "fix the unit in the address for every form that uses the search"): the address search now gives the
-- unit ("Unit 801") and the street ("200 Spencer St") apart, so the unit is kept in line 2. What reads an address is brought in step:
--   skyline_private.address_street_line: the unit before the street, "Unit 801, 200 Spencer St"; a building name stays after the street as before; a line 2 that
--     only repeats the street is left out.
--   Documents to sign for a student left line 2, the postcode and an overseas suburb out; the offer, scholarship and student letters, the invoice, the
--     staff letters and Document Studio printed the unit after the street (a student letter left a building out).
--   student_profile_save takes line 2 (au_line2), the one NAT00080 reads, so somebody who moves can change it.
--   avetmiss_split_street: "Unit 12A" keeps its capital letter; a line 2 that repeats the street or the unit is not reported again as the building.
-- No saved row is changed: the address parts of a student are worked out again only when their details change.
-- Down: put the six functions back from 20261226360000 and the migrations before it, then drop skyline_private.address_street_line.
-- rules-register: ADDRESS-UNIT-EVERYWHERE (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function skyline_private.address_street_line(p_street text, p_line2 text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical address-unit-everywhere 2026-12-30 owner (ADDRESS-UNIT-EVERYWHERE): how an address is printed, the unit before the street; the words are those of avetmiss_split_street; no configurable value.
  select case when a.l2 = '' then a.s when a.s = '' then a.l2
              when right(' ' || lower(a.s), length(a.l2) + 1) = ' ' || lower(a.l2) then a.s
              when a.l2 ~* '^(unit|u|flat|apt|apartment|suite|shop|level)(\s*[a-z]?[0-9]|\s+[0-9a-z])' then a.l2 || ', ' || a.s
              else a.s || ', ' || a.l2 end
    from (select btrim(regexp_replace(coalesce(p_street, ''), '\s+', ' ', 'g')) s, btrim(regexp_replace(coalesce(p_line2, ''), '\s+', ' ', 'g')) l2) a
$$;
revoke all on function skyline_private.address_street_line(text, text) from public, anon, authenticated;

do $s$
declare r record; v text;
begin
  for r in select * from (values
    ('hr.sign_subject(text,uuid)', $q$nullif(btrim(coalesce(d->>'au_street', d->>'ov_street', '')), ''), nullif(btrim(coalesce(d->>'au_suburb', d->>'ov_city', '')), '')$q$,
      $q$nullif(skyline_private.address_street_line(coalesce(nullif(btrim(d->>'au_street'), ''), d->>'ov_street'), case when nullif(btrim(d->>'au_street'), '') is not null then d->>'au_line2' else d->>'ov_line2' end), ''), nullif(btrim(coalesce(d->>'au_suburb', d->>'ov_suburb', d->>'ov_city', '')), '')$q$),
    ('hr.sign_subject(text,uuid)', $q$nullif(btrim(coalesce(d->>'au_postcode', d->>'ov_postcode', '')), '')$q$,
      $q$nullif(btrim(coalesce(d->>'au_zip', d->>'au_postcode', d->>'ov_zip', d->>'ov_postcode', '')), '')$q$),
    ('hr.sign_subject(text,uuid)', $q$nullif(btrim(coalesce(j->>'address_street', '')), ''), nullif(btrim(coalesce(j->>'address_line2', '')), '')$q$,
      $q$nullif(skyline_private.address_street_line(j->>'address_street', j->>'address_line2'), '')$q$),
    ('hr.template_values(uuid)', $q$nullif(btrim(p.address_street), ''), nullif(btrim(p.address_line2), '')$q$,
      $q$nullif(skyline_private.address_street_line(p.address_street, p.address_line2), '')$q$),
    ('public.studio_values(text,uuid)', $q$nullif(btrim(sp.address_street), ''), nullif(btrim(sp.address_line2), '')$q$,
      $q$nullif(skyline_private.address_street_line(sp.address_street, sp.address_line2), '')$q$),
    ('public.application_letter_values(uuid)', $q$nullif(btrim(v ->> 'au_street'), ''), nullif(btrim(v ->> 'au_line2'), '')$q$,
      $q$nullif(skyline_private.address_street_line(v ->> 'au_street', v ->> 'au_line2'), '')$q$),
    ('public.payment_scholarship_letter_data(uuid)', $q$nullif(btrim(s.details->>'au_street'), ''), nullif(btrim(s.details->>'au_line2'), '')$q$,
      $q$nullif(skyline_private.address_street_line(s.details->>'au_street', s.details->>'au_line2'), '')$q$),
    ('public.student_invoice_document(uuid)', $q$nullif(btrim(s.details->>'au_street'), ''), nullif(btrim(s.details->>'au_line2'), '')$q$,
      $q$nullif(skyline_private.address_street_line(s.details->>'au_street', s.details->>'au_line2'), '')$q$),
    ('public.student_letter_data(uuid)', $q$nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(s.address_flat, '')), ''), nullif(btrim(coalesce(s.address_street_number, '')), ''), nullif(btrim(coalesce(s.address_street_name, '')), ''))), '')$q$,
      $q$case when btrim(coalesce(s.details->>'au_street', '')) <> '' then skyline_private.address_street_line(s.details->>'au_street', s.details->>'au_line2') else nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(s.address_flat, '')), ''), nullif(btrim(coalesce(s.address_street_number, '')), ''), nullif(btrim(coalesce(s.address_street_name, '')), ''))), '') end$q$),
    ('public.student_profile_save(uuid,jsonb)', $q$'au_building', 'au_unit', 'au_street',$q$, $q$'au_building', 'au_unit', 'au_line2', 'au_street',$q$)
  ) x(fn, old, new) loop
    v := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    if position(r.new in v) = 0 then
      if (length(v) - length(replace(v, r.old, ''))) / length(r.old) <> 1 then raise exception 'ADDRESS-UNIT-EVERYWHERE anchor not found once: % (%)', r.fn, left(r.old, 60); end if;
      execute replace(v, r.old, r.new);
    end if;
  end loop;
end $s$;

-- rule-policy: technical address-unit-everywhere 2026-12-30 owner (ADDRESS-UNIT-EVERYWHERE): the words that name a unit and the NAT00080 address parts; no configurable value.
create or replace function public.avetmiss_split_street(p_street text, p_line2 text default null)
returns table(building text, flat text, street_number text, street_name text, needs_review boolean)
language plpgsql immutable set search_path = public as $$
declare s text := btrim(regexp_replace(coalesce(p_street, ''), '\s+', ' ', 'g'));
        l2 text := nullif(btrim(regexp_replace(coalesce(p_line2, ''), '\s+', ' ', 'g')), '');
        num constant text := '([0-9]+[A-Za-z]?(?:\s*-\s*[0-9]+[A-Za-z]?)?)';
        m1 text[]; m2 text[]; m3 text[]; m4 text[];
begin
  building := null; flat := null; street_number := null; street_name := null; needs_review := false;
  if s = '' then
    needs_review := l2 is not null; street_name := l2; return next; return;
  end if;
  m1 := regexp_match(s, '^(?:(?:unit|u|flat|apt|apartment|suite|shop)\s*)?([0-9A-Za-z]{1,6})\s*/\s*' || num || '\s+(.+)$', 'i');
  m2 := regexp_match(s, '^((?:unit|u|flat|apt|apartment|suite|shop|level)\s*[0-9A-Za-z]{1,6})\s*,?\s+' || num || '\s+(.+)$', 'i');
  m3 := regexp_match(s, '^(lot\s*[0-9]+[A-Za-z]?)\s*,?\s+(.+)$', 'i');
  m4 := regexp_match(s, '^' || num || '\s*,?\s+(.+)$');
  if m1 is not null then
    flat := m1[1]; street_number := m1[2]; street_name := m1[3];
  elsif m2 is not null then
    flat := case when m2[1] ~ '[A-Z]' then m2[1] else initcap(m2[1]) end; street_number := m2[2]; street_name := m2[3];
  elsif m3 is not null then
    street_number := initcap(m3[1]); street_name := m3[2];
  elsif m4 is not null then
    street_number := m4[1]; street_name := m4[2];
  else
    street_name := s; needs_review := true;
  end if;
  street_number := regexp_replace(street_number, '\s*-\s*', '-', 'g');
  if l2 is not null then
    -- rule-policy: technical address-unit-everywhere 2026-12-30 owner (ADDRESS-UNIT-EVERYWHERE): the NAT00080 address parts hold each part of the address once; no configurable value.
    if right(' ' || lower(s), length(l2) + 1) = ' ' || lower(l2) or lower(l2) in (lower(flat), 'unit ' || lower(flat)) then null;
    elsif flat is null and l2 ~* '^(unit|u|flat|apt|apartment|suite|shop|level)(\s*[a-z]?[0-9]|\s+[0-9a-z])' then flat := case when l2 ~ '[A-Z]' then l2 else initcap(l2) end;
    else building := l2; end if;
  end if;
  if street_name ~* '^(po box|p\.o\. box|gpo box|locked bag)' then needs_review := true; end if;
  flat := left(flat, 30); street_number := left(street_number, 15); street_name := left(street_name, 70); building := left(building, 50);
  return next;
end $$;
notify pgrst, 'reload schema';
