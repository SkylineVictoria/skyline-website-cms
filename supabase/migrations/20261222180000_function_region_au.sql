-- AU-REGION (owner 2026-12-22, PRISMS-SECURITY): every Edge Function runs in Sydney (ap-southeast-2) whatever the caller's location,
-- so student, staff, agent and payment data is processed in Australia. Supabase otherwise runs a function in the region nearest the
-- caller; the region is pinned in the address (forceFunctionRegion). The browser client and the functions pin their own calls
-- (src/lib/functionRegion.ts, supabase/functions/_shared/function-region.ts); this pins the database's calls: public.cron_http_post
-- (every queue, tick and dispatch that starts a function) and public.lms_bulk_dispatch (the one direct net.http_post to a function).
-- scripts/test-function-region.mjs fails on a call that is not pinned.
-- rules-register: AU-REGION

-- rule-policy: regulatory au-region 2026-12-22 owner (AU-REGION): personal data is processed in Australia, Privacy Act APP 8 https://www.oaic.gov.au/privacy/australian-privacy-principles
create or replace function public.function_region_pin(p_url text) returns text language sql immutable set search_path = '' as $$
  select case when p_url is null or position('/functions/v1/' in p_url) = 0 or p_url ~ '[?&]forceFunctionRegion=' then p_url
    else p_url || case when position('?' in p_url) > 0 then '&' else '?' end || 'forceFunctionRegion=ap-southeast-2' end
$$;
comment on function public.function_region_pin(text) is 'AU-REGION: an Edge Function address pinned to Sydney (forceFunctionRegion=ap-southeast-2); other addresses unchanged.';
revoke all on function public.function_region_pin(text) from public, anon, authenticated;

-- rule-policy: regulatory au-region 2026-12-22 owner (AU-REGION): personal data is processed in Australia, Privacy Act APP 8 https://www.oaic.gov.au/privacy/australian-privacy-principles
create or replace function public.cron_http_post(p_job text, url text, headers jsonb DEFAULT '{"Content-Type": "application/json"}'::jsonb, body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'net'
AS $function$
declare v_id bigint;
begin
 -- AU-REGION (owner 2026-12-22): a call to an Edge Function runs in Sydney.
 url := public.function_region_pin(url);
 v_id := net.http_post(url := url, headers := headers, body := body, timeout_milliseconds := timeout_milliseconds);
 insert into public.cron_http_calls(request_id, job, function_name) values (v_id, left(coalesce(nullif(btrim(p_job), ''), 'unknown'), 80), substring(url from '/functions/v1/([a-z0-9-]+)'))
 on conflict (request_id) do nothing;
 return v_id;
end $function$;

-- lms_bulk_dispatch: patched in place (its body is long); the worker address it builds is pinned.
create or replace function pg_temp.au_patch(d text, a text, b text) returns text language plpgsql as $$
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'AU-REGION: anchor not found exactly once: %', left(a, 80); end if;
  return replace(d, a, b);
end $$;
do $$
declare d text;
begin
  d := pg_get_functiondef('public.lms_bulk_dispatch()'::regprocedure);
  if position('function_region_pin' in d) > 0 then return; end if;  -- already patched
  d := pg_temp.au_patch(d, 'perform net.http_post(url=>endpoint,', 'perform net.http_post(url=>public.function_region_pin(endpoint),');
  execute d;
end $$;
