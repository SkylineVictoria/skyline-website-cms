-- PHASE 2a-1 (continuous enrolment): normalised unit prerequisites. One row per (unit, prerequisite) with its kind: `official` (training
-- package prerequisite, mirrored from cms_course_units.prerequisite_ids, which stays the source for the current screens) or `foundation`
-- (a SLIT commencement requirement, kept apart from the official ones). Guards: no self reference, no duplicate, both units of the same
-- course and tenant, no cycle. Additive: no existing function or screen changes.
create table public.unit_prerequisite_links (
 id uuid primary key default gen_random_uuid(),
 unit_id text not null references public.cms_course_units(id) on delete cascade,
 prerequisite_unit_id text not null references public.cms_course_units(id),
 requirement_type text not null default 'official' check (requirement_type in ('official', 'foundation')),
 tenant_id uuid,
 created_at timestamptz not null default now(),
 created_by uuid default auth.uid(),
 constraint unit_prerequisite_links_unique unique (unit_id, prerequisite_unit_id),
 constraint unit_prerequisite_links_not_self check (unit_id <> prerequisite_unit_id)
);
create index unit_prerequisite_links_prerequisite_idx on public.unit_prerequisite_links (prerequisite_unit_id);
alter table public.unit_prerequisite_links enable row level security;
revoke all on table public.unit_prerequisite_links from anon, authenticated;
grant select on table public.unit_prerequisite_links to authenticated;
create policy unit_prerequisite_links_staff_read on public.unit_prerequisite_links for select to authenticated using (coalesce(public.cms_is_staff(), false));

create function public.unit_prerequisite_links_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare a record; b record;
begin
 select u.course_id, c.tenant_id into a from public.cms_course_units u join public.cms_courses c on c.id = u.course_id where u.id = new.unit_id;
 select u.course_id, c.tenant_id into b from public.cms_course_units u join public.cms_courses c on c.id = u.course_id where u.id = new.prerequisite_unit_id;
 if a.course_id is null or b.course_id is null then raise exception 'Both units must exist.' using errcode = '23503'; end if;
 if a.course_id <> b.course_id then raise exception 'A prerequisite must be a unit of the same course.' using errcode = '23514'; end if;
 if a.tenant_id is distinct from b.tenant_id then raise exception 'A prerequisite cannot belong to another tenant.' using errcode = '23514'; end if;
 if new.tenant_id is not null and new.tenant_id is distinct from a.tenant_id then raise exception 'The tenant does not match the course.' using errcode = '23514'; end if;
 new.tenant_id := a.tenant_id;
 if exists (
   with recursive anc(u) as (
     select new.prerequisite_unit_id
     union
     select l.prerequisite_unit_id from public.unit_prerequisite_links l join anc on l.unit_id = anc.u where l.id is distinct from new.id)
   select 1 from anc where u = new.unit_id) then
  raise exception 'That prerequisite would make a circle: it already depends on this unit.' using errcode = '23514';
 end if;
 return new;
end $$;
create trigger unit_prerequisite_links_guard before insert or update on public.unit_prerequisite_links for each row execute function public.unit_prerequisite_links_guard();
revoke all on function public.unit_prerequisite_links_guard() from public, anon, authenticated;

-- Official prerequisites follow the array the screens already save.
create function public.unit_prerequisite_links_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if tg_op = 'UPDATE' and new.prerequisite_ids is not distinct from old.prerequisite_ids then return null; end if;
 delete from public.unit_prerequisite_links l where l.unit_id = new.id and l.requirement_type = 'official'
   and l.prerequisite_unit_id <> all (coalesce(new.prerequisite_ids, '{}'::text[]));
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type)
  select new.id, p, 'official' from unnest(coalesce(new.prerequisite_ids, '{}'::text[])) p
  on conflict (unit_id, prerequisite_unit_id) do nothing;
 return null;
end $$;
create trigger unit_prerequisite_links_mirror after insert or update of prerequisite_ids on public.cms_course_units for each row execute function public.unit_prerequisite_links_mirror();
revoke all on function public.unit_prerequisite_links_mirror() from public, anon, authenticated;

-- Backfill from the existing arrays.
insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type)
 select u.id, p, 'official' from public.cms_course_units u cross join lateral unnest(coalesce(u.prerequisite_ids, '{}'::text[])) p
 on conflict (unit_id, prerequisite_unit_id) do nothing;

-- Staff screens: the links of a course, and SLIT foundation requirements (RTO Managers). Official ones are changed through unit_prerequisites_set.
create function public.unit_prerequisite_links_list(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'unitId', l.unit_id, 'prerequisiteUnitId', l.prerequisite_unit_id, 'type', l.requirement_type) order by l.created_at)
  from public.unit_prerequisite_links l join public.cms_course_units u on u.id = l.unit_id where u.course_id = p_course), '[]'::jsonb);
end $$;
create function public.unit_foundation_requirement_set(p_unit text, p_prerequisite text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can change foundation requirements.' using errcode = '42501'; end if;
 if p_on then
  insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (p_unit, p_prerequisite, 'foundation')
   on conflict (unit_id, prerequisite_unit_id) do nothing;
 else
  delete from public.unit_prerequisite_links where unit_id = p_unit and prerequisite_unit_id = p_prerequisite and requirement_type = 'foundation';
 end if;
 return public.unit_prerequisite_links_list((select course_id from public.cms_course_units where id = p_unit));
end $$;
revoke all on function public.unit_prerequisite_links_list(text), public.unit_foundation_requirement_set(text, text, boolean) from public, anon;
grant execute on function public.unit_prerequisite_links_list(text), public.unit_foundation_requirement_set(text, text, boolean) to authenticated;
