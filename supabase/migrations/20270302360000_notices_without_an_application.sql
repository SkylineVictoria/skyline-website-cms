-- MULTI-TENANT: a notice about fees, a payment plan, a training plan or a moved unit belongs to the student, who may have no application here (added by staff,
-- or brought in from aXcelerate). The email queue refused such a notice and with it the whole step: a refund could not be recorded as paid.
-- rules-register: none no rule changes; the same notices now also go to a student without an application
alter table public.notification_deliveries drop constraint if exists notification_deliveries_subject_ref;
alter table public.notification_deliveries add constraint notification_deliveries_subject_ref check (application_id is not null or support_ticket_id is not null
  or booking_id is not null or assessment_event_id is not null or event like 'support_ticket%' or hub_message_id is not null or event like 'ops\_%'
  or event like 'intake\_group%' or event like 'finance\_%' or event = 'certificate_share' or event = 'certificate_issued' or event like 'student\_letter\_%'
  or event like 'payment\_%' or event like 'training\_plan\_%' or event = 'master_unit_moved') not valid;
