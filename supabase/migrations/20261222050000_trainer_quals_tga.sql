-- TRAINER-QUALS-TGA (owner 2026-12-21, screenshot of a trainer's Cert IV TAE40116 with "Courses added: None": "Don't worry slit
-- cources plz check against tsa and add all which he has"). Not AVETMISS (staff qualifications are not reported; no NAT column).
-- 1. public.tga_components: what training.gov.au says about a qualification, skill set or unit code (title, Current / Superseded,
--    the code that superseded it and whether that one is equivalent). Filled by the database itself (pg_net, the public
--    training.gov.au API, read only), like the Victorian school terms (VIC-TERMS-SERVER); never typed by anyone.
-- 2. Every code read from a staff member's certificates / USI transcript is looked up: when the document is read, every 5 minutes by
--    the system tick (new answers stored, missing codes asked again), when HR opens Employee › Courses (staff_tga_refresh), and once
--    now for every document already stored. An answer is kept 30 days; a code training.gov.au does not know is asked again after a day.
-- 3. public.staff_held_qualifications gains "held": every qualification, skill set and unit on their documents with its
--    training.gov.au title and status, and "tgaPending": codes still waiting for an answer.
-- Rollback (manual): drop the trigger, the tick task row and its line in system_tick, the functions and the two tables; put back
-- staff_held_qualifications without "held" / "tgaPending".
-- rules-register: TRAINER-QUALS-TGA
begin;

create or replace function pg_temp.tq_patch(d text, old text, new text, label text) returns text language plpgsql as $f$
declare n integer;
begin
 n := (length(d) - length(replace(d, old, ''))) / greatest(length(old), 1);
 if n <> 1 then raise exception 'TRAINER-QUALS-TGA anchor "%": found % times (expected 1)', label, n; end if;
 return replace(d, old, new);
end $f$;

-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): training.gov.au answers per code; no configurable value.
create table if not exists public.tga_components (
  code text primary key check (code ~ '^[A-Z0-9]{5,14}$'),
  kind text,
  title text,
  status text,
  superseded_by text,
  superseded_by_equivalent boolean,
  superseded_on date,
  found boolean not null,
  fetched_at timestamptz not null default now()
);
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
comment on table public.tga_components is 'TRAINER-QUALS-TGA: what training.gov.au says about a national code (title, status, superseded by); filled by the database from the public API.';
alter table public.tga_components enable row level security;
revoke all on public.tga_components from public, anon, authenticated;
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
select public.admin_view_attach('public.tga_components'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged

create table if not exists public.tga_component_requests (
  code text primary key,
  request_id bigint not null,
  requested_at timestamptz not null default now()
);
comment on table public.tga_component_requests is 'TRAINER-QUALS-TGA: training.gov.au lookups sent (pg_net) and not answered yet.';
alter table public.tga_component_requests enable row level security;
revoke all on public.tga_component_requests from public, anon, authenticated;
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
select public.admin_view_attach('public.tga_component_requests'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged

-- Ask training.gov.au about the codes not known yet (or known too long ago). Returns how many were asked.
create or replace function public.tga_component_request(p_codes text[]) returns integer
 language plpgsql security definer set search_path to 'public', 'extensions', 'net', 'pg_temp' as $function$
declare c text; v_n integer := 0;
begin
 for c in
  select distinct upper(btrim(x)) from unnest(coalesce(p_codes, '{}')) x
   -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): well-formed national codes only; no configurable value.
   where upper(btrim(x)) ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5}|[A-Z]{2,6}[0-9]{3}[A-Z]?)$'
     and not exists (select 1 from public.tga_components t where t.code = upper(btrim(x))
                      -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): an answer is kept 30 days, "not found" 1 day; no configurable value.
                      and t.fetched_at > now() - case when t.found then interval '30 days' else interval '1 day' end)
     and not exists (select 1 from public.tga_component_requests q where q.code = upper(btrim(x)) and q.requested_at > now() - interval '10 minutes')
   limit 80
 loop
  insert into public.tga_component_requests(code, request_id, requested_at)
  values (c, net.http_get(url := 'https://training.gov.au/api/v1/training/' || c, timeout_milliseconds := 20000), now())
  on conflict (code) do update set request_id = excluded.request_id, requested_at = excluded.requested_at;
  v_n := v_n + 1;
 end loop;
 return v_n;
end $function$;
revoke all on function public.tga_component_request(text[]) from public, anon, authenticated;

-- Store the answers that have arrived. Returns how many were stored.
create or replace function public.tga_component_collect() returns integer
 language plpgsql security definer set search_path to 'public', 'net', 'pg_temp' as $function$
declare r record; j jsonb; m jsonb; v_n integer := 0;
begin
 for r in select q.code, q.request_id, h.status_code, h.content
            from public.tga_component_requests q join net._http_response h on h.id = q.request_id
 loop
  j := null;
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
  if r.status_code = 200 then
   begin j := r.content::jsonb; exception when others then j := null; end;
  end if;
  if j is not null and upper(coalesce(j->>'code', '')) = r.code then
   -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): the newest "superseded by" mapping of training.gov.au; no configurable value.
   select e into m from jsonb_array_elements(coalesce(j->'mappingInformation', '[]'::jsonb)) e
    where e->>'mappingRelation' = 'supersededBy' and upper(coalesce(e->>'code', '')) <> r.code
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
    order by e->>'date' desc nulls last limit 1;
   insert into public.tga_components(code, kind, title, status, superseded_by, superseded_by_equivalent, superseded_on, found, fetched_at)
   values (r.code, lower(nullif(j->>'type', '')), nullif(btrim(j->>'title'), ''),
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
           coalesce(nullif(j->>'usageRecommendationLabel', ''), nullif(j->>'statusLabel', '')),
           upper(nullif(m->>'code', '')), (m->>'isEquivalent')::boolean,
           case when coalesce(j->>'dateSuperseded', '') ~ '^\d{4}-\d{2}-\d{2}' then left(j->>'dateSuperseded', 10)::date end, true, now())
   on conflict (code) do update set kind = excluded.kind, title = excluded.title, status = excluded.status, superseded_by = excluded.superseded_by,
     superseded_by_equivalent = excluded.superseded_by_equivalent, superseded_on = excluded.superseded_on, found = true, fetched_at = now();
   v_n := v_n + 1;
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): part of the rule recorded in fixedRules.ts; no configurable value.
  elsif r.status_code = 404 then
   insert into public.tga_components(code, found, fetched_at) values (r.code, false, now())
   on conflict (code) do update set found = false, fetched_at = now();
   v_n := v_n + 1;
  end if;
  -- other answers (errors, timeouts) are dropped and asked again on a later run
  delete from public.tga_component_requests where code = r.code and request_id = r.request_id;
 end loop;
 delete from public.tga_component_requests where requested_at < now() - interval '1 hour';
 return v_n;
end $function$;
revoke all on function public.tga_component_collect() from public, anon, authenticated;

-- The codes on every current staff certificate / transcript.
create or replace function hr.staff_all_doc_codes() returns text[]
 language sql stable security definer set search_path = hr, pg_temp as $function$
  select coalesce(array_agg(distinct upper(btrim(x))), '{}')
    from hr.staff_documents d, unnest(string_to_array(coalesce(d.extracted->>'training_codes', ''), ',')) x
   -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): certificates and transcripts (as TRAINER-QUALIFICATIONS-READ); no configurable value.
   where d.is_current and d.category in ('Academic', 'TAE') and btrim(x) <> '';
$function$;
revoke all on function hr.staff_all_doc_codes() from public, anon, authenticated;

-- System tick: store what arrived, ask about what is still missing.
create or replace function public.tga_lookups_tick() returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_stored integer; v_asked integer;
begin
 v_stored := public.tga_component_collect();
 v_asked := public.tga_component_request(hr.staff_all_doc_codes());
 return jsonb_build_object('stored', v_stored, 'asked', v_asked);
end $function$;
revoke all on function public.tga_lookups_tick() from public, anon, authenticated;

-- Employee › Courses: store what arrived and ask about this person's missing codes; returns how many are still waiting.
create or replace function public.staff_tga_refresh(p_staff uuid) returns jsonb
 language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_codes text[];
begin
 -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): Admins and RTO Managers (as Employee › Courses); no configurable value.
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 v_codes := hr.staff_doc_codes(p_staff);
 perform public.tga_component_collect();
 perform public.tga_component_request(v_codes);
 return jsonb_build_object('pending', (select count(*) from public.tga_component_requests q where q.code = any (v_codes)));
end $function$;
revoke all on function public.staff_tga_refresh(uuid) from public, anon;
grant execute on function public.staff_tga_refresh(uuid) to authenticated;

-- A document's codes are looked up as soon as it is read; a failed request never fails the document's save.
create or replace function hr.staff_document_tga_lookup() returns trigger
 language plpgsql security definer set search_path to 'hr', 'public', 'pg_temp' as $function$
begin
 -- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): certificates and transcripts are looked up on training.gov.au; no configurable value.
 if new.is_current and new.category in ('Academic', 'TAE') and coalesce(new.extracted->>'training_codes', '') <> ''
    and (tg_op = 'INSERT' or new.extracted->>'training_codes' is distinct from old.extracted->>'training_codes') then
  begin
   perform public.tga_component_request(string_to_array(new.extracted->>'training_codes', ','));
  exception when others then
   raise warning 'TRAINER-QUALS-TGA lookup not sent: %', sqlerrm;
  end;
 end if;
 return null;
end $function$;
revoke all on function hr.staff_document_tga_lookup() from public, anon, authenticated;
drop trigger if exists staff_document_tga_lookup on hr.staff_documents;
create trigger staff_document_tga_lookup after insert or update of extracted on hr.staff_documents
 for each row execute function hr.staff_document_tga_lookup();

-- The system tick runs it every 5 minutes.
insert into public.system_tick_tasks(task, kind, enabled) values ('tga-lookups', 'tick', true) on conflict (task) do nothing;
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.system_tick()'::regprocedure);
 d := pg_temp.tq_patch(d, $o$        when 'hr-holiday-sync' then$o$, $o$        when 'tga-lookups' then public.tga_lookups_tick()::text
        when 'hr-holiday-sync' then$o$, 'system_tick');
 execute d;
end $patch$;

-- Employee › Courses: every code on their documents with what training.gov.au says.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.staff_held_qualifications(uuid)'::regprocedure);
-- rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): adds the training.gov.au list to Employee › Courses; display only, no configurable value.
 d := pg_temp.tq_patch(d, $o$    'tae', hr.staff_tae_code(v_codes),$o$, $o$    -- TRAINER-QUALS-TGA: every code on their documents, with its training.gov.au title and status
    'held', coalesce((select jsonb_agg(jsonb_build_object('code', h.c, 'found', t.found, 'kind', t.kind, 'title', t.title, 'status', t.status,
        'supersededBy', t.superseded_by, 'equivalent', t.superseded_by_equivalent,
        'qualification', h.c ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5})$')
        order by (h.c ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5})$') desc, h.c)
      from unnest(v_codes) h(c) left join public.tga_components t on t.code = h.c), '[]'::jsonb),
    'tgaPending', (select count(*) from public.tga_component_requests q where q.code = any (v_codes)),
    'tae', hr.staff_tae_code(v_codes),$o$, 'held');
 execute d;
end $patch$;

-- Once now: every code already on a staff document is asked about (sent when this commits).
select public.tga_component_request(hr.staff_all_doc_codes());

commit;
