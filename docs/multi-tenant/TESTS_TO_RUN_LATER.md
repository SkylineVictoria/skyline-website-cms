# Tests not run in this build

| Test | Command |
|---|---|
| Full lab replay | `node scripts/lab/server.mjs --p04-complete` |
| All SQL suites (they were written for one RTO: set `PGOPTIONS='-c app.tenant_id=<SLIT id>'` or update their fixtures first) | every file in `supabase/tests` on a fresh lab |
| Full browser set | `node scripts/lab/staff-lab.mjs e2e` |
| Offline logic tests, whole set | the `npm run test:*` scripts except integration, local-acceptance and e2e |
| Load test of simultaneous numbering | not written; use pgbench on `tenancy.nextval` |
| Storage rule suite | `supabase/tests/phase2_storage_policy.sql` |
