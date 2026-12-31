# Tests not run in this build

| Test | Command |
|---|---|
| Full lab replay of all migrations | `node scripts/lab/server.mjs --p04-complete` |
| Full browser set | `node scripts/lab/staff-lab.mjs e2e` (needs an address registered for port 3011) |
| Whole offline set | every `npm run test:*` except `*:integration`, `*:local-acceptance` and `test:e2e` |
| Many people taking numbers at once | not written; use pgbench on `tenancy.next_number` |
| Storage rules | `supabase/tests/phase2_storage_policy.sql` passes (553); still to do: a signed-in file read by an admin, a student and an agent |
| Load | not written |
| Real providers | Stripe Connect, Microsoft approval, Postmark, ClickSend, USI, Azure, Xero with a second organisation's own accounts (MANUAL_STEPS.md) |
| Desktop app update | 1.0.6 to a signed 1.1.0 with the update key on a spare computer |

Repeatable checks of this build: `node scripts/multi-tenant/isolation-check.mjs`, `node scripts/multi-tenant/desktop-check.mjs`, `deno run --no-lock -A scripts/multi-tenant/connections-mock.ts`.

## SQL suites: every failure explained (31 December 2026)
Each suite ran on a fresh lab with main's code (6d8fc202) and on one with this branch (31 migrations). The made-up records of each suite now say which RTO they belong to; that alone was the cause where "test data" is written.

Main's code: 34 suites, one failing case (phase2_authorization_red 116). This branch: 33 suites pass entirely, phase2_authorization_red 580 of 585.

| Suite | Before | Cause | Now |
|---|---|---|---|
| acm | 1 case at SLIT, 5 at Harbour | Test data (words "SLIT" and "Melbourne", records without an RTO) and a real fault: applications of an agency that is switched off could not be changed | 876 of 876 |
| qualification | 5 | Test data | 247 of 247 |
| student_payments | 6, then stopped | Test data: a certificate of a course that did not exist | 647 of 647 |
| assessment_management | 1, then stopped | Test data: records of two RTOs written in one go | 888 of 888 |
| hrms_time_leave | 16, then stopped | Test data, and a real fault in who may read a public holiday | 423 of 423 |
| staff_attendance, studio_relations, student_board, compliance_rules | stopped early | Test data | 452, 449, 192 and 191, all pass |
| social | stopped early | Test data, and a real fault: the topic list of an RTO | 349 of 349 |
| phase2_storage_policy | not run | - | 553 of 553 |

### The five cases left in phase2_authorization_red
No test was changed to make these pass.
| Case | Label | What it is |
|---|---|---|
| 116 | Already failing on main | The catalogue has 27 steps the default workflow does not list. The owner decides. |
| 28, 29 | By design | They expect the older cut-down menu for a second RTO. The owner chose the full one. |
| 358 | By design, wording | A switched-off RTO's registration change is still refused, but with "Registration not found" instead of "not allowed". |
| 502 | To approve | The list of functions that answer without signing in does not have this build's: `rto_by_address` and `rto_profile` (the website and the sign-in page need them) and helpers of the `tenancy` schema, which the web API does not offer. |

### Cases whose expected answer changed
Changed with the design, not to hide a fault. Please look at them once.
- assessment_management: case 5 and the settings row expect SLIT's own row instead of a shared one; a person working under another RTO's address is refused instead of being shown an empty list.
- hrms_time_leave: holidays are read as a person of the RTO sees them, so the counts of the import include the shared row; one case more.
- continuous_enrolment 23 also accepts the refusal of the new ownership guard, which comes first.
- phase4_authorization_positive: the payments rule test looks at the rules that give access (the new ones only take away), and reads the vault through the RTO's own view.
- public_assistant_integration: overwriting another RTO's cache is refused instead of quietly doing nothing.
- bring_a_friend: the owner check is off for one made-up line. staff_attendance: one case uses a real class.

### "This batch is full", explained and fixed
continuous_enrolment gave "This batch is full (5 seats)" once. A group takes 10 students and each class of a unit 5; automatic placement always took the earliest class, even a full one, although a later class of the same unit had a seat. Main does the same. Fixed by migration 20270302150000: placement takes the next class with a seat. The chance event that filled the fifth seat in that one run was not seen again in 107 repeats, so it is not named here.
