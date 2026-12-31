# Test report

One line per test. PASS means the result itself was checked, not that a page opened. MOCKED means an outside service was replaced by a stand-in.
Check again: docs/multi-tenant/TEST_PROGRESS.md says how each step is run. The list of everything in the app is TEST_CHECKLIST.md.

Totals: 43 tests: 42 passed, 1 failed, 0 blocked, 0 not run; 0 of them mocked.

## Automatic tests
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| all | - | Fresh lab: every migration replayed | PASS | 1,432 migrations, no error |
| all | - | Migration numbers against main (check-merge-order) | PASS | Migration order: OK |
| all | - | Type-check | PASS | exit 0 |
| all | - | Lint | PASS | exit 0 |
| all | - | Build | PASS | exit 0, 49 s |
| all | - | Offline test scripts (22) | PASS | every script exit 0 |
| all | - | deno check of every edge function | PASS | 64 of 64 |
| all | - | AVETMISS gate | PASS | 31 migration files checked |
| all | - | Business rules gate | PASS | 25 rule identifiers |
| all | - | SQL suite acm | PASS | 876 of 876 |
| all | - | SQL suite application_student_signs | PASS | 464 of 464 |
| all | - | SQL suite assessment_management | PASS | 888 of 888 |
| all | - | SQL suite avetmiss_audit | PASS | 36 of 36 |
| all | - | SQL suite avetmiss_nat | PASS | 62 of 62 |
| all | - | SQL suite avetmiss_no_junk | PASS | 44 of 44 |
| all | - | SQL suite avetmiss_unit_location | PASS | 18 of 18 |
| all | - | SQL suite bring_a_friend | PASS | 165 of 165 |
| all | - | SQL suite compliance_rules | PASS | 191 of 191 |
| all | - | SQL suite continuous_enrolment | PASS | 837 of 837 |
| all | - | SQL suite document_extraction_integration | PASS | 26 of 26 |
| all | - | SQL suite hr_staff_registration | PASS | 771 of 771 |
| all | - | SQL suite hrms_time_leave | PASS | 423 of 423 |
| all | - | SQL suite people_directory | PASS | 89 of 89 |
| all | - | SQL suite phase2_authorization_red | FAIL | 585 of 586; case 117 (was 116): the default workflow lists 27 steps fewer than the catalogue. Main fails it too; owner: leave it |
| all | - | SQL suite phase2_cms_trigger | PASS | 8 of 8 |
| all | - | SQL suite phase2_draft_preservation | PASS | 13 of 13 |
| all | - | SQL suite phase2_extraction_fencing | PASS | 34 of 34 |
| all | - | SQL suite phase2_identity_compensation | PASS | 3 of 3 |
| all | - | SQL suite phase2_identity_contract | PASS | 8 of 8 |
| all | - | SQL suite phase2_index_fencing | PASS | 23 of 23 |
| all | - | SQL suite phase2_reconciliation | PASS | 3 of 3 |
| all | - | SQL suite phase2_storage_policy | PASS | 553 of 553 |
| all | - | SQL suite phase4_authorization_positive | PASS | 1101 of 1101 |
| all | - | SQL suite public_assistant_integration | PASS | 67 of 67 |
| all | - | SQL suite qualification | PASS | 247 of 247 |
| all | - | SQL suite qualification_brief | PASS | 318 of 318 |
| all | - | SQL suite social | PASS | 349 of 349 |
| all | - | SQL suite staff_attendance | PASS | 452 of 452 |
| all | - | SQL suite student_board | PASS | 192 of 192 |
| all | - | SQL suite student_payments | PASS | 647 of 647 |
| all | - | SQL suite studio_compliance | PASS | 41 of 41 |
| all | - | SQL suite studio_relations | PASS | 449 of 449 |
| all | - | SQL suite xero_exchange | PASS | 461 of 461 |
