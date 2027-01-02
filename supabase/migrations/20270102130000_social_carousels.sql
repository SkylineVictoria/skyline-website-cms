-- SOCIAL-CAROUSEL: ordered, tenant-owned pictures in the existing versioned post.
begin;
-- rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): additive supported media format; no existing rows changed.
alter table public.social_posts drop constraint social_posts_kind_ck;
alter table public.social_posts add constraint social_posts_kind_ck check (kind in ('post', 'short', 'carousel'));

create or replace function skyline_private.social_carousel_problems(x public.social_posts) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare n integer; valid integer; v text[] := '{}';
begin
  if x.kind <> 'carousel' then return v; end if;
  -- rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): current supported platform transport constraints.
  if not (x.platforms <@ array['facebook', 'instagram']::text[]) then v := v || 'Carousels can go to Facebook and Instagram only.'::text; end if;
  if jsonb_typeof(x.lines) is distinct from 'array' then return v || 'Add ordered carousel slides.'::text; end if;
  n := jsonb_array_length(x.lines);
  if exists (select 1 from jsonb_array_elements(x.lines) l where concat_ws(' ', l->>'text', l->>'detail', l->>'alt') ~ '\[[^\]]*\]') then
    v := v || 'Fill in every carousel slide [gap] first.'::text;
  end if;
  -- rule-policy: technical social 2027-01-02 owner (SOCIAL-CAROUSEL): two to ten images, bounded to the supported carousel transport.
  if n not between 2 and 10 then v := v || 'A carousel needs 2 to 10 pictures.'::text; end if;
  -- rule-policy: security social 2027-01-02 owner (SOCIAL-CAROUSEL): resolve media by same-tenant ID and exact saved path; never trust client paths.
  select count(*) into valid from jsonb_array_elements(x.lines) l
    join public.social_media m on m.id::text = l->>'mediaId' and m.path = l->>'path'
    where m.tenant_id is not distinct from x.tenant_id and m.kind = 'image' and m.mime = 'image/jpeg'
      and m.width = 1080 and m.height = 1350 and btrim(coalesce(l->>'alt','')) <> '';
  if valid <> n or (x.lines->0->>'mediaId') is distinct from x.media_id::text then
    v := v || 'Review every carousel picture and its description.'::text;
  end if;
  return v;
end $$;
revoke all on function skyline_private.social_carousel_problems(public.social_posts) from public, anon, authenticated, service_role;
select public.business_rule_patch_function('skyline_private.social_problems(public.social_posts)'::regprocedure,
  $o$return v;$o$, $n$return v || skyline_private.social_carousel_problems(x);$n$, 1);

-- Claim carries resolved media in the approved version's original order, never arbitrary storage paths.
select public.business_rule_patch_function('public.social_work_claim(integer)'::regprocedure,
  $o$'media', (select jsonb_build_object('path', m.path, 'kind', m.kind, 'mime', m.mime, 'seconds', m.seconds) from public.social_media m where m.id = x.media_id),$o$,
  $n$'media', (select jsonb_build_object('path', m.path, 'kind', m.kind, 'mime', m.mime, 'seconds', m.seconds) from public.social_media m where m.id = x.media_id),
      'slides', case when x.kind = 'carousel' then (select coalesce(jsonb_agg(jsonb_build_object('path', m.path, 'alt', l.value->>'alt') order by l.ordinality), '[]'::jsonb)
        from jsonb_array_elements(x.lines) with ordinality l(value, ordinality)
        join public.social_media m on m.id::text = l.value->>'mediaId' and m.path = l.value->>'path'
        where m.tenant_id is not distinct from x.tenant_id and m.kind = 'image' and m.mime = 'image/jpeg') end,$n$, 1);
commit;
