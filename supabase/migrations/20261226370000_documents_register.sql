-- DOCUMENTS-REGISTER (owner 2026-12-26: "Redesigned Documents experience"): one register of every document made, wherever it was made:
-- signing requests, Letters of Offer, CoE / VoE documents, staff offers and Document Studio documents. It reads the records each area
-- already keeps (no copy, no second store) and never changes them. Admins only.
-- Down: drop function public.documents_register(jsonb).
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create or replace function public.documents_register(p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_q text := lower(btrim(coalesce(p_args ->> 'q', '')));
  v_status text := nullif(p_args ->> 'status', '');
  v_source text := nullif(p_args ->> 'source', '');
  -- rule-policy: technical documents-register 2026-12-26 owner (DOCUMENTS-REGISTER): the register shows up to 500 documents at a time, newest first; no configurable value.
  v_limit integer := least(greatest(coalesce((p_args ->> 'limit')::integer, 200), 1), 500);
  v_rows jsonb; v_counts jsonb;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can see the Documents register.' using errcode = '42501'; end if;
  with docs as (
    -- signing requests (a Letter of Offer sent for signing is listed once, under Letters of Offer)
    select 'signing'::text as source, r.id::text as id, r.title, r.recipient_name as subject, coalesce(r.subject_type, '') as subject_kind, r.subject_id::text as subject_id,
           -- rule-policy: technical documents-register 2026-12-26 owner (DOCUMENTS-REGISTER): the statuses of the register (awaiting signature, signed, superseded, failed, issued, draft); no configurable value.
           case when r.state = 'signed' then 'signed' when r.state in ('sent', 'viewed', 'partial', 'sending') then 'awaiting_signature' when r.state = 'email_failed' then 'failed'
                when r.state in ('void', 'declined', 'expired') then 'superseded' else 'draft' end as status,
           r.state as detail, coalesce(r.sent_at, r.created_at) as issued_at, r.signed_at, coalesce(r.template_version::text, '') as version, r.reference, coalesce(r.signed_hash, r.original_hash, '') as hash
      from hr.sign_requests r where r.offer_letter_id is null and public.tenant_scope(r.tenant_id)
    union all
    select 'offer', o.id::text, 'Letter of Offer', coalesce(nullif(o.recipient_name, ''), a.reference), 'application', o.application_id::text,
           case when o.signed_at is not null then 'signed'
                when exists (select 1 from public.enrollment_offer_letters n where n.application_id = o.application_id and n.issued_at > o.issued_at) then 'superseded'
                when o.signing_request_id is not null then 'awaiting_signature' else 'issued' end,
           case when o.accepted_at is not null then 'accepted' else '' end, o.issued_at, o.signed_at,
           btrim(concat_ws(' ', o.template_name, case when o.template_version is not null then 'v' || o.template_version end)), a.reference, coalesce(o.signed_sha256, o.sha256, '')
      from public.enrollment_offer_letters o join public.enrollment_applications a on a.id = o.application_id where public.tenant_scope(o.tenant_id)
    union all
    select 'coe', c.id::text, case when lower(c.kind) = 'voe' then 'Verification of Enrolment' else 'Confirmation of Enrolment' end, a.reference, 'application', c.application_id::text,
           case when c.superseded_at is not null then 'superseded' else 'issued' end, coalesce(c.document_number, ''), coalesce(c.issued_at, c.uploaded_at), null::timestamptz, '', a.reference, coalesce(c.sha256, '')
      from public.enrollment_coe_documents c join public.enrollment_applications a on a.id = c.application_id where public.tenant_scope(c.tenant_id)
    union all
    select 'staff_offer', s.id::text, 'Staff offer' || case when s.filename is not null then ': ' || s.filename else '' end, btrim(concat_ws(' ', p.first_name, p.last_name)), 'employee', s.profile_id::text,
           case when s.signed_at is not null then 'signed' when s.withdrawn_at is not null or s.declined_at is not null then 'superseded' when s.sent_at is not null then 'awaiting_signature' else 'draft' end,
           case when s.declined_at is not null then 'declined' when s.withdrawn_at is not null then 'withdrawn' else '' end, coalesce(s.sent_at, s.uploaded_at), s.signed_at, '', coalesce(p.staff_number, ''), coalesce(s.signed_sha256, s.sha256, '')
      from hr.staff_offers s join hr.staff_profiles p on p.id = s.profile_id
    union all
    select 'studio', i.id::text, i.title, i.subject_label, i.subject_kind, i.subject_id::text,
           case when exists (select 1 from public.studio_issued n where n.reissue_of = i.id) then 'superseded' else 'issued' end,
           case when i.reissue_of is not null then 'reissue' else '' end, i.issued_at, null::timestamptz,
           (select it.name || ' ' || format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision) from public.studio_versions v join public.studio_items it on it.id = v.item_id where v.id = i.version_id), '', i.file_sha256
      from public.studio_issued i where public.tenant_scope(i.tenant_id)
  ), hit as (
    select * from docs d where (v_q = '' or lower(concat_ws(' ', d.title, d.subject, d.reference, d.version)) like '%' || v_q || '%') and (v_source is null or d.source = v_source)
  )
  select coalesce((select jsonb_agg(to_jsonb(x) order by x.issued_at desc nulls last) from (select * from hit h where v_status is null or h.status = v_status order by h.issued_at desc nulls last limit v_limit) x), '[]'::jsonb),
         coalesce((select jsonb_object_agg(c.status, c.n) from (select status, count(*) as n from hit group by status) c), '{}'::jsonb)
    into v_rows, v_counts;
  return jsonb_build_object('rows', v_rows, 'counts', v_counts);
end $fn$;
revoke all on function public.documents_register(jsonb) from public, anon;
grant execute on function public.documents_register(jsonb) to authenticated, service_role;
-- rules-register: DOCUMENTS-REGISTER (fixedRules.ts)
