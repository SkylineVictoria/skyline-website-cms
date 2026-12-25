-- STUDIO-DESIGN (owner 2026-12-25: "premium, context-aware AI Design Assistant" for Document Studio): the design library.
-- Every option the AI Design Assistant makes is kept here as a private candidate (kind, name, the structured design, its colour roles,
-- the admin's answers and instruction, who asked, when, the AI provider and model). Candidates are never Studio components: "Use" puts
-- one into a Studio draft through public.studio (check-out, save, check-in), and the version it became is recorded on the candidate.
-- A candidate's design is never changed afterwards: editing makes a new candidate pointing at the one it came from. Admins only.
-- rules-register: STUDIO-DESIGN
-- rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the AI design library (private candidates, Admins only); no configurable value.

create table if not exists public.studio_designs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  conversation uuid not null,
  round integer not null default 1 check (round between 1 and 200),
  design_kind text not null check (design_kind in ('logo', 'palette', 'font', 'page_layout', 'header', 'footer', 'letterhead', 'wording', 'template')),
  component_kind text not null check (char_length(component_kind) between 2 and 40),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  why text not null default '' check (char_length(why) <= 300),
  palette jsonb not null default '{}'::jsonb check (jsonb_typeof(palette) = 'object'),
  spec jsonb not null default '{}'::jsonb check (jsonb_typeof(spec) = 'object' and pg_column_size(spec) < 200000),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  instruction text not null default '' check (char_length(instruction) <= 1000),
  source text not null default 'ai' check (source in ('ai', 'edit', 'copy')),
  provider text not null default '' check (char_length(provider) <= 40),
  model text not null default '' check (char_length(model) <= 80),
  based_on uuid references public.studio_designs (id) on delete set null,
  favourite boolean not null default false,
  archived boolean not null default false,
  status text not null default 'candidate' check (status in ('candidate', 'used')),
  used_item uuid references public.studio_items (id) on delete set null,
  used_version uuid references public.studio_versions (id) on delete set null,
  used_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists studio_designs_tenant_kind on public.studio_designs (tenant_id, design_kind, created_at desc);
create index if not exists studio_designs_conversation on public.studio_designs (conversation, round);
comment on table public.studio_designs is 'STUDIO-DESIGN: private AI design candidates for Document Studio (never published components).';

alter table public.studio_designs enable row level security;
revoke all on table public.studio_designs from public, anon, authenticated;
grant select on table public.studio_designs to authenticated;
grant all on table public.studio_designs to service_role;
-- rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): only Admins of the organisation see its design library.
create policy studio_designs_read on public.studio_designs for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));

-- The design itself never changes once kept (only its name, favourite, archive and "used" marks).
create or replace function public.studio_design_kept() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if (new.design_kind, new.component_kind, new.palette, new.spec, new.answers, new.instruction, new.source, new.provider, new.model, new.conversation, new.round, new.created_by, new.created_at, new.tenant_id)
     is distinct from (old.design_kind, old.component_kind, old.palette, old.spec, old.answers, old.instruction, old.source, old.provider, old.model, old.conversation, old.round, old.created_by, old.created_at, old.tenant_id) then
    -- rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): a kept design is never changed; editing makes a new one.
    raise exception 'A kept design is never changed. Edit it to make a new one.' using errcode = '55000';
  end if;
  return new;
end $fn$;
drop trigger if exists studio_design_kept on public.studio_designs;
create trigger studio_design_kept before update on public.studio_designs for each row execute function public.studio_design_kept();

create or replace function public.studio_design(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  d public.studio_designs;
  v public.studio_versions;
  v_conv uuid;
  v_round integer;
  v_ids uuid[] := '{}';
  o jsonb;
begin
  -- rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): only an Admin uses the AI Design Assistant and its library.
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use the design library.' using errcode = '42501'; end if;

  if p_action = 'keep' then
    -- A round of options (3 to 5 from the AI, or one edited / copied design).
    if jsonb_typeof(p_args -> 'options') is distinct from 'array' or jsonb_array_length(p_args -> 'options') not between 1 and 5 then
      raise exception 'A round keeps one to five designs.' using errcode = '23514';
    end if;
    v_conv := coalesce((p_args ->> 'conversation')::uuid, gen_random_uuid());
    select coalesce(max(round), 0) + 1 into v_round from public.studio_designs where conversation = v_conv and public.tenant_scope(tenant_id);
    if (p_args ->> 'based_on') is not null and not exists (select 1 from public.studio_designs x where x.id = (p_args ->> 'based_on')::uuid and public.tenant_scope(x.tenant_id)) then
      raise exception 'The design it came from was not found.' using errcode = 'P0002';
    end if;
    for o in select * from jsonb_array_elements(p_args -> 'options') loop
      insert into public.studio_designs (conversation, round, design_kind, component_kind, name, why, palette, spec, answers, instruction, source, provider, model, based_on)
      values (v_conv, v_round, p_args ->> 'design_kind', p_args ->> 'component_kind', left(btrim(coalesce(o ->> 'name', '')), 80), left(coalesce(o ->> 'why', ''), 300),
        coalesce(o -> 'palette', '{}'::jsonb), coalesce(o -> 'spec', '{}'::jsonb), coalesce(p_args -> 'answers', '{}'::jsonb), left(coalesce(p_args ->> 'instruction', ''), 1000),
        coalesce(p_args ->> 'source', 'ai'), left(coalesce(p_args ->> 'provider', ''), 40), left(coalesce(p_args ->> 'model', ''), 80), (p_args ->> 'based_on')::uuid)
      returning id into d.id;
      v_ids := v_ids || d.id;
    end loop;
    return jsonb_build_object('conversation', v_conv, 'round', v_round, 'ids', to_jsonb(v_ids));
  end if;

  select * into d from public.studio_designs where id = (p_args ->> 'id')::uuid;
  if not found or not public.tenant_scope(d.tenant_id) then raise exception 'The design was not found.' using errcode = 'P0002'; end if;

  if p_action = 'favourite' then update public.studio_designs set favourite = coalesce((p_args ->> 'on')::boolean, not d.favourite) where id = d.id; return jsonb_build_object('ok', true); end if;
  if p_action = 'archive' then update public.studio_designs set archived = coalesce((p_args ->> 'on')::boolean, not d.archived) where id = d.id; return jsonb_build_object('ok', true); end if;
  if p_action = 'rename' then
    if char_length(btrim(coalesce(p_args ->> 'name', ''))) not between 1 and 80 then raise exception 'Give the design a name (up to 80 characters).' using errcode = '23514'; end if;
    update public.studio_designs set name = btrim(p_args ->> 'name') where id = d.id; return jsonb_build_object('ok', true);
  end if;
  if p_action = 'used' then
    -- Recorded after "Use" saved it into a Studio item (the version it became, when checked in).
    select * into v from public.studio_versions where id = (p_args ->> 'version')::uuid;
    if (p_args ->> 'version') is not null and (not found or not public.tenant_scope(v.tenant_id)) then raise exception 'The version was not found.' using errcode = 'P0002'; end if;
    if (p_args ->> 'item') is not null and not exists (select 1 from public.studio_items i where i.id = (p_args ->> 'item')::uuid and public.tenant_scope(i.tenant_id)) then
      raise exception 'The item was not found.' using errcode = 'P0002';
    end if;
    update public.studio_designs set status = 'used', used_item = coalesce((p_args ->> 'item')::uuid, v.item_id), used_version = v.id, used_at = now() where id = d.id;
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'Unknown design action.' using errcode = '22023';
end $fn$;
revoke all on function public.studio_design(text, jsonb) from public, anon;
grant execute on function public.studio_design(text, jsonb) to authenticated;

select public.admin_view_attach('public.studio_designs');
-- The other Document Studio tables (20261226220000, 20261226250000) were made without the Switch view write log: added here.
select public.admin_view_attach('public.studio_versions');
select public.admin_view_attach('public.studio_links');
select public.admin_view_attach('public.studio_events');
select public.admin_view_attach('public.studio_data_sources');
select public.admin_view_attach('public.studio_connections');
select public.admin_view_attach('public.studio_issued');
