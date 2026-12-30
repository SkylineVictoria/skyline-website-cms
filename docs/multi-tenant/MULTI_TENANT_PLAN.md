# Multi-tenant plan

One codebase, one database, several RTOs. SLIT is the first RTO and keeps working as it does today.

## How it works
1. **Which RTO?** `tenancy.ctx()` answers for every request: set by server code, else the verified web address the site sends (`x-tenant-domain`), else, with no web request at all, the person's only membership. An unknown or suspended address gives no RTO, and no RTO sees nothing. There is no fallback to SLIT.
2. **Who owns a row?** `tenancy.tables` lists every table as owned, child (its parent proves the RTO), shared, platform, system, mixed or special. The isolation check fails on a table that is not listed.
3. **Enforced by the database.** Each table gets one restrictive policy written from that list, and a first trigger that names the RTO of a new row, keeps it, and refuses links to another RTO's records.
4. **Functions obey it too.** Security-definer functions belong to `tenant_definer`, a role that row security applies to, so a function that forgets the RTO still sees only one. The few that cannot are listed in `tenancy.bypass_functions` with the reason and are reviewed by hand.
5. **Edge Functions obey it too.** After proving the caller, a function names the RTO in `x-skyline-tenant`; the API then runs the call as `tenant_service`, held to that RTO by the same policies.
6. **One full system for all.** The older reduced "tenant website" branches are no longer switched on; every RTO runs what SLIT runs, on its own rows and settings.

## Order
Phase 0 inventory. Phase 1 database (foundation and SLIT backfill, ownership rules, isolation, numbering, settings per RTO). Phase 2 sign-in, storage, Edge Functions. Phase 3 modules a to i. Phase 4 platform area and onboarding. Phase 5 integrations. Phase 6 desktop app 1.1.0. Phase 7 demo RTOs. Phase 8 finish.

## New table checklist
Add a row to `tenancy.tables`, then `select tenancy.attach('public.x'); select tenancy.protect('public.x');`, and a new security-definer function ends with `select tenancy.hand_over();`. `node scripts/multi-tenant/isolation-check.mjs` says what was forgotten.
