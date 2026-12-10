-- PHASE 2b-3: a delivery session may belong to a unit batch with no parent cohort (an independent prerequisite or catch-up batch), so
-- class_sessions.batch_id (the cohort) can be empty as long as the session names its unit batch. Relaxing a NOT NULL cannot break existing writers.
alter table public.class_sessions alter column batch_id drop not null;
alter table public.class_sessions add constraint class_sessions_has_batch check (batch_id is not null or unit_batch_id is not null);
