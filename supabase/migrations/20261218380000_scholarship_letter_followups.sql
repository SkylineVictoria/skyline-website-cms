-- SCHOLARSHIP-LETTER-FOLLOWUPS (owner 2026-12-18, after the ZZSCH0001 check of SCHOLARSHIP-AWARD-LETTER):
-- 1. Fee box: "Course fee (tuition before scholarships)" counts every applied scholarship, the plan-change ones included
--    (ZZSCH0001: $9,500, Scholarship −$1,500, Total payable $8,000). The plan's own totals are unchanged: a plan-change scholarship is
--    already in the plan total and is still never taken off twice (payment_scholarship_total keeps counting only Add scholarship ones).
-- 2. Letters print the ABN from the settings as "20 643 760 721" (11 digits in groups 2-3-3-3; anything else is printed as entered).
-- 3. The scholarship letter email starts the notification worker straight away (first send and re-send), even while an earlier worker call
--    has not answered yet, instead of waiting for the next system tick. No new scheduled job.
-- No AVETMISS data.
-- rule-policy: technical scholarship-letter-followups 2026-12-18 owner (SCHOLARSHIP-LETTER-FOLLOWUPS): display / formatting and send timing only; no configurable value.
-- rules-register: SCHOLARSHIP-AWARD-LETTER

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then raise exception '%: expected % copies of "%", found %', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n; end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;

-- 1. Every applied scholarship of a plan, for display: the course fee before scholarships = the plan total + this.
create or replace function public.payment_scholarship_shown_total(p_plan uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(x.amount_cents), 0)::bigint from public.payment_scholarships x where x.plan_id = p_plan and x.status = 'applied';
$$;
revoke all on function public.payment_scholarship_shown_total(uuid) from public, anon;
grant execute on function public.payment_scholarship_shown_total(uuid) to authenticated, service_role;

select pg_temp.patch_fn('public.payment_plan_full_json_base(uuid, text)'::regprocedure, array[
  '''scholarshipCents'', public.payment_scholarship_total(p.id), ''courseFeeCents'', p.total_cents + public.payment_scholarship_total(p.id)',
  '''scholarshipCents'', public.payment_scholarship_shown_total(p.id), ''courseFeeCents'', p.total_cents + public.payment_scholarship_shown_total(p.id)', '1']);

-- 2. The ABN as printed on letters.
create or replace function public.letter_format_abn(p text) returns text language sql immutable set search_path = public as $$
  select case when regexp_replace(coalesce(p, ''), '\s', '', 'g') ~ '^[0-9]{11}$'
    then regexp_replace(regexp_replace(coalesce(p, ''), '\s', '', 'g'), '^([0-9]{2})([0-9]{3})([0-9]{3})([0-9]{3})$', '\1 \2 \3 \4')
    else btrim(coalesce(p, '')) end;
$$;
/** An institute value from the settings as letters print it (the ABN grouped; everything else as entered). */
create or replace function public.letter_institute_value(p_ref text, p_raw text) returns text language sql immutable set search_path = public as $$
  select case when p_ref = 'abn' then public.letter_format_abn(p_raw) else p_raw end;
$$;

select pg_temp.patch_fn('public.application_letter_values(uuid)'::regprocedure, array[
  'when ''institute'' then raw := coalesce(btrim(to_jsonb(st) ->> r.source_ref), '''');',
  'when ''institute'' then raw := public.letter_institute_value(r.source_ref, coalesce(btrim(to_jsonb(st) ->> r.source_ref), ''''));', '1']);
select pg_temp.patch_fn('public.payment_letter_values(uuid)'::regprocedure, array[
  '(select coalesce(btrim(to_jsonb(st) ->> r.source_ref), '''') as val)',
  '(select public.letter_institute_value(r.source_ref, coalesce(btrim(to_jsonb(st) ->> r.source_ref), '''')) as val)', '1']);
select pg_temp.patch_fn('public.payment_scholarship_letter_data(uuid)'::regprocedure, array[
  'jsonb_build_object(''value'', btrim(to_jsonb(st) ->> r.source_ref), ''raw'', btrim(to_jsonb(st) ->> r.source_ref),',
  'jsonb_build_object(''value'', public.letter_institute_value(r.source_ref, btrim(to_jsonb(st) ->> r.source_ref)), ''raw'', btrim(to_jsonb(st) ->> r.source_ref),', '1']);

-- 3. Start the notification worker now (one call; the worker claims each delivery under its own lease, so a second run never sends twice).
create or replace function public.notification_dispatch_now() returns bigint
language plpgsql security definer set search_path to 'public', 'vault', 'net' as $$
declare v_key text; v_id bigint;
begin
  -- the workers' off switch: nothing starts while system-tick is switched off (the lab, or an owner pause)
  if not exists (select 1 from cron.job where jobname = 'system-tick' and active) then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'notification_service_role_key' limit 1;
  if nullif(v_key, '') is null then return null; end if;
  v_id := public.cron_http_post('notification-delivery-worker',
    url := 'https://xcpydisstlvtvcsqnjob.supabase.co/functions/v1/notification-delivery',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
  insert into public.notification_dispatch_state(id, last_request_id, last_dispatched_at) values (true, v_id, now())
  on conflict (id) do update set last_request_id = excluded.last_request_id, last_dispatched_at = excluded.last_dispatched_at;
  return v_id;
exception when others then return null;
end $$;
revoke all on function public.notification_dispatch_now() from public, anon, authenticated;

select pg_temp.patch_fn('public.payment_scholarship_email(uuid, text, text)'::regprocedure, array[
  'insert into public.payment_scholarship_emails(delivery_id, scholarship_id, kind, by_name) values (v_id, x.id, p_kind, p_by);',
  'insert into public.payment_scholarship_emails(delivery_id, scholarship_id, kind, by_name) values (v_id, x.id, p_kind, p_by);' || chr(10)
    || '  -- SCHOLARSHIP-LETTER-FOLLOWUPS: the letter email goes straight away, not on the next system tick' || chr(10)
    || '  perform public.notification_dispatch_now();', '1']);

