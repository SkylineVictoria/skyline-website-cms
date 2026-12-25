-- DOC-READ-PARALLEL (owner 2026-12-25: "himani was very fast why mihir is so slow in reading fix plz"). The shared document reader
-- claimed ONE job at a time for the whole system (20261015082434): while any document was being read, nothing else started. When an
-- Edge worker was shut down mid-read (Mihir: a 10-page 5.7 MB academic file was checked in the same worker as his licence), the dead
-- job kept its 4-minute lease and every other document of every student waited for it, then for the next 5-minute retry.
-- Now up to 3 documents are read at once (a dead read holds one place, the others go on), and a lease is 150 seconds (a read is
-- bounded at 90 seconds by Azure, 60 by OpenAI), so a dead read is picked up again sooner. Lease fencing (SEC-18) is unchanged.
-- Down: re-run portal_claim_document_extraction_job from 20261025051949.
begin;

CREATE OR REPLACE FUNCTION public.portal_claim_document_extraction_job()
 RETURNS SETOF enrollment_document_extraction_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_job public.enrollment_document_extraction_jobs;
begin
 if not pg_try_advisory_xact_lock(9341,20261015) then return; end if;
 -- rule-policy: technical doc-read-parallel 2026-12-25 owner (DOC-READ-PARALLEL): up to 3 documents are read at once; no configurable value.
 if (select count(*) from public.enrollment_document_extraction_jobs where tenant_id is null and state='processing'
  and (lease_expires_at is null or lease_expires_at>=now())) >= 3 then return; end if;
 select * into v_job from public.enrollment_document_extraction_jobs where tenant_id is null and
  ((state='queued' and next_attempt_at<=now()) or (state='processing' and lease_expires_at<now()))
 order by next_attempt_at,created_at for update skip locked limit 1;
 if not found then return; end if;
 update public.enrollment_document_extraction_jobs set state='processing',attempt_count=attempt_count+1,  -- rule-policy: technical doc-read-parallel 2026-12-25 owner (DOC-READ-PARALLEL): up to 3 documents read at once with a 150-second lease; no configurable value.
 started_at=now(),updated_at=now(),lease_expires_at=now()+interval '150 seconds',lease_token=gen_random_uuid()
 where id=v_job.id returning * into v_job;
 update public.enrollment_application_documents set metadata=jsonb_set(metadata,'{extraction}',  -- rule-policy: technical doc-read-parallel 2026-12-25 owner (DOC-READ-PARALLEL): up to 3 documents read at once with a 150-second lease; no configurable value.
 coalesce(metadata->'extraction','{}'::jsonb)||jsonb_build_object('status',case when metadata#>>'{extraction,status}'='confirmed' then 'confirmed' else 'processing' end),true)  -- rule-policy: technical doc-read-parallel 2026-12-25 owner (DOC-READ-PARALLEL): up to 3 documents read at once with a 150-second lease; no configurable value.
 where id=v_job.document_id and application_id=v_job.application_id and tenant_id is null and is_current;
 return next v_job;
end; $function$;
revoke all on function public.portal_claim_document_extraction_job() from public, anon, authenticated;
grant execute on function public.portal_claim_document_extraction_job() to service_role;

commit;
