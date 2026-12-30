# Progress (Mode B build)

Exact state, updated after every phase. Work resumes from "Next step".

| Phase | State |
| --- | --- |
| 0 Start and inventory | Done |
| 1 Database foundation | Done (migrations 20261231010000 to 070000 on the BRANCH) |
| 2 Sign-in, storage, edge functions | In progress |
| 3 Modules a to i | To do |
| 4 Platform area and onboarding | To do (database part of setting up an RTO is done: `tenancy.provision`) |
| 5 Integrations | To do |
| 6 Windows desktop app | To do (repository found, clean, 1.0.6) |
| 7 Demo RTOs | To do |
| 8 Finish | To do |

- **Next step:** put every edge function on `_shared/tenant.ts`, deploy to the BRANCH.
- **Blocked:** nothing.
- **Last migration on the BRANCH:** 20261231070000.
- **Functions deployed in this build:** none yet.
- **Starting commit:** 9ccc647c. **Last commit:** see `git log` of this branch. Desktop repository: untouched (aad1880).
- **Restore point of the BRANCH:** taken before the first migration, kept outside the repository.

## Checks
| Check | Last result |
| --- | --- |
| Backfill proof (rolled back, synthetic rows) | Pass: 346 tables, second run changes nothing, undo and repeat give the same count |
| `node scripts/multi-tenant/isolation-check.mjs` | see the last phase entry below |

