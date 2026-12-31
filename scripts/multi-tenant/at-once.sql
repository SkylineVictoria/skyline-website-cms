-- 20 people at the same moment: applications, the same press, student / invoice / receipt numbers, a class group and a unit with 5 free seats.
-- Run on a throwaway copy of the lab with the demo organisations (it saves rows), as supabase_admin over 127.0.0.1 (the lab's own local login).
-- The PreReq rule is switched off in the copy first, so that only the seats decide: alter table batch_students disable trigger zz_prereq_chain;
\set ON_ERROR_STOP 1
create extension if not exists dblink with schema extensions;
set search_path=public,extensions;
create temp table res(what text, n int, ok boolean, r text, ms int);
create function pg_temp.all20(p_what text, p_n int, p_pre text, p_sql text) returns void language plpgsql as $f$
declare i int; t timestamptz; r text; e text; begin
 for i in 1..p_n loop perform dblink_connect('c'||i,'host=127.0.0.1 user=supabase_admin password=postgres dbname='||current_database()); perform dblink_exec('c'||i,'begin'); perform * from dblink('c'||i,p_pre) x(a text); end loop;
 t:=clock_timestamp(); for i in 1..p_n loop perform dblink_send_query('c'||i, replace(p_sql,'$N',i::text)||'; commit'); end loop;
 for i in 1..p_n loop r:=null; e:=null; begin select x.a into r from dblink_get_result('c'||i) x(a text); perform x.a from dblink_get_result('c'||i) x(a text); perform x.a from dblink_get_result('c'||i) x(a text); exception when others then e:=sqlerrm; end;
  insert into res values(p_what,i,e is null,coalesce(e,r),extract(epoch from clock_timestamp()-t)*1000); end loop;
 for i in 1..p_n loop perform dblink_disconnect('c'||i); end loop; end $f$;
create function pg_temp.pre(p_host text,p_sub text) returns text language sql as $$ select format($q$select set_config('request.headers','{"x-tenant-domain":"%s"}',false)||set_config('request.jwt.claims','{"sub":"%s","role":"authenticated"}',false)||set_config('role','authenticated',false)$q$,p_host,p_sub) $$;
create function pg_temp.srv(p_t text) returns text language sql as $$ select format($q$select set_config('app.tenant_id','%s',false)$q$,p_t) $$;
-- 1. applications
select pg_temp.all20('20 new applications, one RTO',20,pg_temp.pre('harbour.localhost','69d13338-feb7-4b6f-8300-d2fb30662c04'),$q$select portal_start_blank_application('zz-conc-$N-'||md5('$N'))::text$q$);
select pg_temp.all20('the same press 20 times',20,pg_temp.pre('harbour.localhost','69d13338-feb7-4b6f-8300-d2fb30662c04'),$q$select portal_start_blank_application('zz-same-press-0001-abcdef')::text$q$);
-- 2. numbers
select pg_temp.all20('20 new students, one RTO',20,pg_temp.srv('8db3e175-8095-47eb-8687-9ce6657da579'),$q$insert into enrollment_students(tenant_id,agency_id,full_name,email) values('8db3e175-8095-47eb-8687-9ce6657da579','b762d100-e628-4906-8ec7-f4da4bc581da','ZZ Conc $N','zz.conc.$N@blackhole.postmarkapp.com') returning student_number$q$);
select pg_temp.all20('20 invoice numbers, Harbour',20,pg_temp.srv('8db3e175-8095-47eb-8687-9ce6657da579'),$q$select student_invoice_next_number()$q$);
select pg_temp.all20('20 invoice numbers, SLIT',20,pg_temp.srv('3dd6a319-2f9b-47a4-bfce-40a1d417074e'),$q$select student_invoice_next_number()$q$);
select pg_temp.all20('20 receipt numbers, SLIT',20,pg_temp.srv('3dd6a319-2f9b-47a4-bfce-40a1d417074e'),$q$select payment_receipt_next_number()$q$);
-- 3. joining a batch with 5 seats
create table zz_seat as select b.id batch, u.id unit_batch, u.unit_id, ci.course_id, b.intake_id from intake_batches b join course_intakes ci on ci.id=b.intake_id join intake_batch_units u on u.batch_id=b.id where u.tenant_id='8db3e175-8095-47eb-8687-9ce6657da579' and b.archived_at is null and u.status in ('open','planned') order by b.cohort_type desc limit 1;
begin; set local session_replication_role=replica;
update intake_batches b set capacity=5+(select count(distinct enrolment_id) from batch_students s where s.batch_id=b.id and s.archived_at is null) where id=(select batch from zz_seat); update intake_batch_units u set capacity=5+(select count(*) from batch_allocations a where a.batch_id=u.id and a.allocation_status in ('active','suspended')), status='open' where id=(select unit_batch from zz_seat);
create table zz_enr as select row_number() over(order by s.id)::int n, gen_random_uuid() id, s.id student from enrollment_students s where full_name like 'ZZ Conc %';
insert into intake_enrolments(id,student_id,intake_id,course_id,tenant_id,status) select e.id,e.student,z.intake_id,z.course_id,'8db3e175-8095-47eb-8687-9ce6657da579','active' from zz_enr e, zz_seat z; commit;
select 'seat batch', * from zz_seat;
select pg_temp.all20('20 students join a class group of 5 seats',20,pg_temp.srv('8db3e175-8095-47eb-8687-9ce6657da579'),$q$insert into batch_students(enrolment_id,batch_id,role) select e.id,z.batch,'home' from zz_enr e,zz_seat z where e.n=$N returning 'in'$q$);
select pg_temp.all20('20 students take a unit of 5 seats',20,pg_temp.srv('8db3e175-8095-47eb-8687-9ce6657da579'),$q$insert into batch_allocations(enrolment_id,unit_id,batch_id,tenant_id) select e.id,z.unit_id,z.unit_batch,'8db3e175-8095-47eb-8687-9ce6657da579' from zz_enr e,zz_seat z where e.n=$N returning 'in'$q$);
select what, count(*) filter(where ok) worked, count(distinct r) filter(where ok) different, max(ms) ms, left(string_agg(distinct r,' ; ') filter(where not ok),240) refused from res group by what order by min(ctid);
select 'in the group',count(*),(select capacity from intake_batches where id=(select batch from zz_seat)) from batch_students where batch_id=(select batch from zz_seat) and archived_at is null;
select 'in the unit',count(*),(select capacity from intake_batch_units where id=(select unit_batch from zz_seat)) from batch_allocations where batch_id=(select unit_batch from zz_seat) and allocation_status='active';
select 'applications', count(*), count(distinct reference) from enrollment_applications;
