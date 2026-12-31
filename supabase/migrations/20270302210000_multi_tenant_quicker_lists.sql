-- MULTI-TENANT: the applications, invoices and Qualifications lists work out the costly parts only for the rows they show. The answers are the same.
-- Before, with 2,000 records: every application's completion and next steps, every invoice's items and payments, and seven look-ups per Qualification
-- were worked out for each opening of the list, whichever page was shown.
-- rules-register: none quicker lists, changes no rule

create or replace function public.portal_query_applications(p_search text default ''::text, p_status text default ''::text, p_agency uuid default null::uuid, p_agent uuid default null::uuid, p_course text default ''::text, p_intake text default ''::text, p_sort text default 'updated'::text, p_direction text default 'desc'::text, p_limit integer default 25, p_offset integer default 0, p_stale_days integer default 0)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare result jsonb; sort_column text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  sort_column := case p_sort when 'reference' then 'reference' when 'student' then 'student_name' when 'agency' then 'agency_name' when 'agent' then 'agent_name' when 'status' then 'status' when 'completion' then 'completion' when 'created' then 'created_at' else 'updated_at' end;
  if p_direction not in ('asc', 'desc') or p_limit not between 1 and 100 or p_offset < 0 or length(p_search) > 200 or p_stale_days not between 0 and 3650 then raise exception 'Invalid page request' using errcode = '22023'; end if;
  execute format($query$
  with filtered as materialized (
    select a.id,a.reference,a.status,
    coalesce(nullif(btrim(s.full_name),''), nullif(btrim(concat_ws(' ',s.details->>'first_name',s.details->>'last_name')),''), a.student_name) student_name,
    coalesce(nullif(s.email,''), a.student_email) student_email,
    a.intake,%s completion,a.agency_id,a.assigned_agent_id,
    a.created_at,a.updated_at,a.submitted_at,a.is_test,coalesce(g.name,'') agency_name,
    coalesce(nullif(p.full_name,''), ag.full_name, '') agent_name
    from public.portal_scoped_applications() a left join public.agencies g on g.id=a.agency_id left join public.portal_profiles p on p.id=a.assigned_agent_id
    left join public.enrollment_students s on s.id=a.student_id left join public.agents ag on ag.id=s.agent_id
    where ($1='' or position(lower($1) in lower(concat_ws(' ',a.student_name,a.student_email,a.reference,s.full_name,s.email,s.phone,s.details->>'first_name',s.details->>'last_name')))>0)
    and ($2='' or a.status=$2) and ($3 is null or a.agency_id=$3) and ($4 is null or a.assigned_agent_id=$4)
    and ($5='' or exists(select 1 from public.enrollment_application_courses c where c.application_id=a.id and c.course_code=$5))
    and ($6='' or position(lower($6) in lower(a.intake))>0)
    and ($9=0 or (a.status in ('draft', 'awaiting_student_signature')
      and greatest(a.updated_at, coalesce((select max(l.last_used_at) from public.guest_document_links l where l.application_id=a.id), a.updated_at)) < now()-make_interval(days=>$9)
      and not exists(select 1 from public.guest_document_links l where l.application_id=a.id and l.revoked_at is null and l.completed_at is null and l.expires_at>now())))
  ), page as (select * from filtered order by %I %s,id asc limit $7 offset $8)
  select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(to_jsonb(page) || jsonb_build_object(
    'completion', coalesce(page.completion, public.application_completion(page.id)),
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('courseId',c.course_id,'code',c.course_code,'title',c.course_title,'variant',c.variant)),'[]') from public.enrollment_application_courses c where c.application_id=page.id),
    'next_statuses', public.application_next_statuses(page.id),
    'live_link', exists(select 1 from public.guest_document_links l where l.application_id=page.id and l.revoked_at is null and l.completed_at is null and l.expires_at>now()))
    order by page.%I %s, page.id asc) from page),'[]'))
  $query$, case when sort_column = 'completion' then 'public.application_completion(a.id)' else 'null::integer' end, sort_column, p_direction, sort_column, p_direction)
  into result using p_search, p_status, p_agency, p_agent, p_course, p_intake, p_limit, p_offset, p_stale_days;
  return result;
end;
$function$;

create or replace function public.qualification_list(p_status text[] default null::text[], p_search text default null::text, p_student uuid default null::uuid, p_application uuid default null::uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  -- the same row as public.qualification_row_json, read for all rows at once: a field added there is added here
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'label', public.qualification_label(e.status), 'type', e.enrolment_type,
    'studentId', e.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'courseId', ci.course_id, 'courseCode', c.code, 'courseName', c.name, 'intakeId', ci.id, 'intakeName', coalesce(nullif(btrim(ci.label), ''), to_char(ci.start_date, 'DD Mon YYYY')),
    'startDate', coalesce(e.course_start_date, e.enrolled_on), 'endDate', e.course_end_date, 'enrolledOn', e.enrolled_on,
    'resumeDate', e.resume_date, 'withdrawnOn', e.withdrawn_on, 'statusChangedAt', e.status_changed_at, 'archived', e.archived_at is not null,
    'applicationId', e.application_id, 'applicationReference', a.reference, 'coeNumber', e.coe_number, 'voeNumber', e.voe_number,
    'openTasks', coalesce(t.n, 0)) order by coalesce(e.course_start_date, e.enrolled_on) desc, e.id)
    from public.intake_enrolments e
    join public.course_intakes ci on ci.id = e.intake_id
    left join public.cms_courses c on c.id = ci.course_id
    left join public.enrollment_students s on s.id = e.student_id
    left join public.enrollment_applications a on a.id = e.application_id
    left join (select x.enrolment_id, count(*) n from public.qualification_tasks x where x.status = 'open' group by x.enrolment_id) t on t.enrolment_id = e.id
    where (p_status is null or cardinality(p_status) = 0 or e.status = any(p_status))
      and (p_student is null or e.student_id = p_student)
      and (p_application is null or e.application_id = p_application)
      and (q is null or s.full_name ilike '%' || q || '%' or coalesce(s.student_number, '') ilike '%' || q || '%' or coalesce(c.code, '') ilike '%' || q || '%'
           or coalesce(c.name, '') ilike '%' || q || '%' or coalesce(e.coe_number, '') ilike '%' || q || '%')), '[]'::jsonb);
end
$function$;

create or replace function public.finance_invoices_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare f jsonb := coalesce(p_filters, '{}'::jsonb); v_q text := lower(nullif(btrim(f->>'q'), '')); v_status text := nullif(f->>'status', '');
  v_course text := nullif(f->>'courseId', ''); v_from date; v_to date; v_page int := greatest(coalesce(nullif(f->>'page', '')::int, 1), 1);
  v_size int := least(greatest(coalesce(nullif(f->>'pageSize', '')::int, 25), 1), 200); v_rows jsonb; v_total int; v_sum jsonb; v_today date;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Admins only' using errcode = '42501'; end if;
  begin v_from := nullif(f->>'from', '')::date; exception when others then v_from := null; end;
  begin v_to := nullif(f->>'to', '')::date; exception when others then v_to := null; end;
  v_today := public.course_intake_today();
  -- the status is the one public.student_invoice_json gives; the whole invoice is read only for the page shown
  with found as materialized (
    select v.id, v.invoice_date d, v.total_cents, v.paid_cents, v.balance_cents,
      case when v.is_void then 'void' when v.balance_cents = 0 and v.total_cents > 0 then 'paid'
           when v.due_date is not null and v.due_date < v_today then 'overdue' when v.paid_cents > 0 then 'part_paid' else 'unpaid' end status
    from public.student_invoices v
    join public.enrollment_students s on s.id = v.student_id
    left join public.cms_courses c on c.id = v.course_id
    where (v_q is null or lower(concat_ws(' ', v.invoice_number, s.full_name, s.email, s.student_number, c.code)) like '%' || v_q || '%')
      and (v_course is null or v.course_id = v_course)
      and (v_from is null or v.invoice_date >= v_from) and (v_to is null or v.invoice_date < v_to)
  ), page as (select id, d from found where v_status is null or status = v_status order by d desc nulls last, id limit v_size offset (v_page - 1) * v_size)
  select (select count(*) from found where v_status is null or status = v_status),
    (select jsonb_build_object('totalCents', coalesce(sum(total_cents) filter (where status <> 'void'), 0),
      'paidCents', coalesce(sum(paid_cents) filter (where status <> 'void'), 0),
      'balanceCents', coalesce(sum(balance_cents) filter (where status <> 'void'), 0),
      'overdue', count(*) filter (where status = 'overdue'), 'invoices', count(*) filter (where status <> 'void')) from found),
    (select coalesce(jsonb_agg(public.student_invoice_json(page.id) order by page.d desc nulls last, page.id), '[]'::jsonb) from page)
    into v_total, v_sum, v_rows;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'page', v_page, 'pageSize', v_size, 'summary', v_sum);
end
$function$;

select tenancy.hand_over();
