# Test report

One line per test. PASS means the result itself was checked, not that a page opened. MOCKED means an outside service was replaced by a stand-in.
Check again: docs/multi-tenant/TEST_PROGRESS.md says how each step is run. The list of everything in the app is TEST_CHECKLIST.md.

Totals: 858 tests: 841 passed, 3 failed, 0 blocked, 14 not run; 388 of them mocked.

## Automatic tests
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| all | - | Fresh lab: every migration replayed | PASS | main's 1,400 migrations on an empty database, then this branch's 63: no error |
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
| all | - | SQL suite compliance_rules | PASS | 198 of 198 |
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
| lab | system | continuous_enrolment on the quicker placement (20270302110000) | PASS | 837/837, run 3 times so far |
| all | - | Order test: main's database with made-up rows in 670 tables, then the 50 migrations of this branch in order | PASS | order-test.mjs in the main lab: 50 of 50 ran, no row lost, 6,322 rows belong to SLIT, 0 without an owner |
| all | - | Fresh lab with every migration of the branch, then all 34 database suites | PASS | 1,452 migrations; one known case fails (phase2_authorization_red 117, on main too); two tests that failed only around New Year corrected |
| all 3 RTOs (BRANCH) | - | Processing time of the edge functions, from the BRANCH's own log of the last 24 hours | PASS | 64 functions, none stopped for using too much; highest 0.69 s of the 2 s allowed (document-signing) |
| all | - | Second round, final code: fresh lab with every migration, then all 34 database suites | PASS | 1,458 migrations, no error; one known case fails (phase2_authorization_red 117, on main too), all others pass, continuous_enrolment 839 of 839 |
| all | - | Second round, final code: isolation check, desktop-check, connections-mock (MOCKED), AVETMISS gate, business rules, merge order, deno check, type-check, lint | PASS | isolation 22 of 22, deno check 64 of 64, every other check exit 0 |
| all | - | Second round, final code: offline test scripts | PASS | every script exit 0; staff-registration 257 of 257 |
| all | - | After migration 20270302310000: all 34 database suites on fresh copies | PASS | 10456/10457 cases; only the known case 117 of phase2_authorization_red differs, as on main |
| all | - | Final code: all 34 database suites | PASS | every case but the known case 117 of phase2_authorization_red, which main fails too |
| all | - | Final code: type-check, lint (no warnings), build, 19 offline scripts, deno check of 64 functions, AVETMISS gate, business rules, merge order, secret scan | PASS | every command exit 0 on the pushed code |
| all | - | Order test: an empty copy of main filled with made-up rows, then the 64 migrations of this branch in order | PASS | 64 of 64 ran, no row lost, 4,843 rows belong to SLIT, 0 without an owner |
| all 3 RTOs | - | Final code: isolation check and desktop-check on the BRANCH | PASS | 23 of 23; every line of desktop-check |
| all | - | Final code: connections-mock (Stripe Connect, Microsoft, staff and signing mail, parent's link) | PASS (MOCKED) | every line passed; nothing left the computer |
| all | - | Last run: every migration on an empty lab, then the order test, then all 34 database suites | PASS | 1,400 migrations of main and 64 of this branch, no error; order test passed; 33 suites pass entirely (continuous_enrolment 839 of 839), phase2_authorization_red 585 of 586 (case 117, main too) |
| all | - | Last run: type-check, lint, build, offline scripts, deno check, merge order, AVETMISS and business-rule gates, secret scan | PASS | every command exit 0; deno check 64 of 64; 19 offline scripts; main not moved (6d8fc202) |
| all | - | Last run: isolation check, desktop-check, connections-mock | PASS (MOCKED) | isolation 23 of 23 on the BRANCH; the other two all passed in the lab |
| all | - | After the last fix (attendance, day of a place): full replay with all 64 migrations, order test, all 34 database suites | PASS | 33 suites pass entirely (staff_attendance 459 of 459, with a new case that fails without the fix), phase2_authorization_red 585 of 586 (case 117, main too) |
| all | - | After the last fix: type-check, lint, build, offline scripts, deno check 64 of 64, business rules, AVETMISS, merge order, secret scan; isolation check on the BRANCH, desktop-check, connections-mock | PASS (MOCKED) | all passed; connections are mocked |

## Security
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| all 3 RTOs | All 23 sign-ins and a visitor | Files: 21 kinds of stored file at each RTO, read by every sign-in at every RTO's address (rolled back) | PASS | BRANCH and lab: 0 files of another RTO; own files open; suspended and unknown address: none |
| all 3 RTOs | Platform Super Admin | Application documents of an RTO stay closed | PASS | Found open for files, fixed by 20270302120000; isolation.sql 18/18 |
| harbour | agent, consultant, employee | Every table through the database API at 3 RTO addresses, an unknown and a suspended one | PASS | 4,396 requests each, 0 server errors; only official lists, public website content and the person's own profile |
| harbour | Admin, trainer, student, agent | Switched-off sign-in: every table read again | PASS | Lab, rolled back: Admin fell from 90 tables to public lists and their own staff record; not an Admin any more |
| harbour, slit | Admin at two RTOs | Removed at Harbour through Users › Remove | PASS | At Harbour: public lists only (90 tables before, 15 after); at SLIT nothing changed (87) |
| harbour | Admin, trainer, student, agent | Suspended RTO | PASS | 0 rows in every table; nobody is an Admin or staff there |
| all | System | The last Admin of an RTO cannot be removed | PASS | Refused: This is the last Admin |
| slit → harbour | Visitor and server code | Public links opened at another RTO's address: certificate share, letter check, booking page, auditor link, survey, guest documents, guardian and student invitations | PASS | Each table of links 1 row at its own address, 0 at the other and at an unknown one; pages answer gone / not valid |
| harbour | Admin, students, agent, visitor | Live updates (realtime) | PASS | BRANCH: a change at SLIT and Harbour reached Harbour's Admin only for Harbour; nobody received the other RTO's |
| All | every role | every database function called as each role against another RTO's records (2,079 functions, about 21,500 calls a role) | PASS | 0 records of another RTO; what remains is what each organisation shows the public; internal helpers are no longer called directly (20270302170000, 20270302190000) |
| All | suspended RTO | a suspended RTO's address names nobody | PASS | 1,688 answers, 0 hits after 20270302180000 (before: SLIT's name on the enquiry page and the sign-up form) |
| All | Admin, agent, student, trainer, visitor | Search, lists and exports asked for the people of the other two organisations, on the own and the other address | PASS | BRANCH, 25 search functions and 4 exports, 7,156 requests, 0 answers with another organisation's people; own people found |
| All | Admin, agent, student, trainer, visitor | Private files of another organisation: signed link, download, public address, picture service, details, copy, list | PASS | BRANCH, 8 doors, every one refused or empty |
| SLIT, Harbour, Outback | admin, agent, student | Addresses of another organisation's records typed by hand (application, student, course, batch, Qualification, employee, invoice, form) | PASS | 51 addresses in 5 walks on the BRANCH: not found or an empty list each time, nothing of the other organisation on the screen |
| Harbour, Outback (lab) | All | SLIT's name, address or email in any record made during the browser runs (every table with an owner) | PASS | only words the tests typed themselves ("Welcome to SLIT", a question "Checked by SLIT"); no email, letter, notice or invoice names SLIT |
| all 3 RTOs | every sign-in and visitor | Second round: search, lists, exports | PASS | BRANCH, 7,156 requests; Harbour and Outback 0 answers with another organisation's people; the 38 hits of SLIT's demo Admin at Harbour are their own second membership |
| all 3 RTOs | every sign-in and visitor | Second round: private files | PASS | BRANCH, rolled back: 71 combinations, 0 files of another organisation |
| harbour | Admin, trainer, student, agent, visitor | Second round: every edge function action with SLIT's ids | PASS | BRANCH, 312 calls a role: nothing of SLIT; usi-service bulk_verify only repeats the id it was given in its refusal |
| harbour, slit, outback | suspended RTO, removed member, person at two RTOs | Second round: every table and role after removal and suspension | PASS | Lab copy of the BRANCH, rolled back: removed at Harbour = no role, not an Admin, 0 applications there, SLIT unchanged; suspended RTO = nobody is Admin or staff |
| slit, harbour | visitor and server code | Second round: public links at another RTO's and an unknown address | PASS | Lab copy, rolled back: 16 kinds of link, each organisation sees only its own |
| harbour | Admin | Staff link and agency invitation with an id that is not Harbour's | PASS | BRANCH: staff-admin answers Staff application not found, portal-admin-users answers 404 Invitation not found |
| All | 7 kinds of sign-in and visitor | Second round, final code: every database function called with another RTO's ids | PASS | Lab copy of the BRANCH with migration 20270302300000: 1,976 functions, about 20,400 calls a role; trainer, student, agent, visitor and a suspended RTO's Admin 0 hits; the other hits read one by one: the caller's own second organisation, the person who belongs to both, or what SLIT shows anyone at its address; control run 643 hits, so the check can see leaks |
| all 3 RTOs | visitor and 12 sign-ins | Second round, final code: every table read through the database API at every address | PASS | 4,396 requests for each sign-in; only official lists, the public website's content and the caller's own organisation's rows came back |
| all 3 RTOs | every sign-in and visitor | Third round on the final code: files, lists, search, exports, functions, signed links, suspended and removed members | PASS | BRANCH: 71 combinations of files, 0 of another organisation; tables and functions as in the second round; the only foreign names are those SLIT's demo Admin may see as a member of Harbour |
| all 3 RTOs | every sign-in and visitor | Last run: files, lists, search, exports, live updates, every edge function action, every table at every address | PASS | BRANCH: 71 combinations of files, 0 of another organisation; 7,156 search requests; 312 actions a role; 71,296 table requests; what was found is official lists, the caller's own rows, or the one demo person who belongs to both |
| All | 10 kinds of sign-in and visitor | After the last migration: every database function called with another RTO's ids | PASS | Lab copy of the BRANCH with migration 20270302370000: 1,976 functions, about 20,400 calls a role; trainer, student, agent, visitor and a suspended RTO's Admin 0 hits; every other hit read: the caller's own record, the person who belongs to both, what SLIT shows any visitor, a name of somebody who belongs to both, or the log of a refused attempt |

## At once
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| harbour | Agent and server | 20 new applications, students, invoices, receipts at the same moment | PASS | 20 different numbers each; the same press 20 times made 1 application |
| harbour | Server | 20 students join a class group with 5 free seats | PASS | Was 20 in (group of 6 held 21), fixed by 20270302140000: 5 in, 15 refused |
| harbour | Server | 20 students take a unit with 5 free seats | PASS | 5 in, 15 refused |

## Classes and places
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| - | - | A full first class with a later one free | PASS | continuous_enrolment case 29: fails with 'This batch is full' on the old code, passes with 20270302150000 |
| - | - | qualification, acm, student_payments, avetmiss_nat after 20270302150000 | PASS | 247, all, 647, 62 cases |

## Commissions
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT (lab) | Admin, RTO Manager, agency admin, accountant, consultant | commissions.spec 12 browser tests | PASS | m2-lab, built site |

## HR
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT (lab) | Admin, employee, trainer | staff-admin.spec 21 browser tests, password change included | PASS (MOCKED) | m2-lab, built site; mail MOCKED |
| SLIT (lab) | applicant, new employee | staff-registration.spec 5 browser tests: job form, onboarding, phone width | PASS (MOCKED) | m2-lab; mail MOCKED |
| SLIT | employee | Tax step of staff onboarding: Foreign resident, then Continue | PASS | found and fixed: the reply to an earlier save put the old answer back and Continue did nothing (main too) |
| SLIT | admin | Attendance week and month with 138 employees | PASS | month 24.8 s to 9.2 s, week 5.3 s to 3.4 s, identical answers (md5); migration 20270302230000 |

## Assistant
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | visitor | public_assistant_integration.sql and document_extraction_integration.sql | PASS (MOCKED) | 67/67 and 26/26, MOCKED provider |
| SLIT | visitor | test:public-assistant:local-acceptance: a PDF is read, answered with its source, forgotten when unpublished | PASS (MOCKED) | lab, MOCKED provider; found and fixed: a PDF document could never be indexed (main too) |

## Files
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| All | every role | phase2_storage_policy.sql after the grants were tidied | PASS | 553/553 |
| all | 22 sign-ins and visitor at 5 addresses | Every private storage area on the BRANCH: own files readable, other organisations' files never | PASS | filep2.sql on the BRANCH, rolled back: 71 combinations, other = 0 in every one; a visitor and an unknown or suspended address read nothing |

## Assessment
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | student, trainer | three counted attempts: three Not Yet Satisfactory end them; Satisfactory earlier completes | PASS | browser, ASM-THREE-ATTEMPTS, 614 s |
| SLIT | student | RIICWD525E workbook, 36 steps | PASS | browser |
| SLIT | Student, trainer | Workbook: answer, sign, submit, Not Yet Satisfactory, second attempt, marking | PASS | assessments.spec: CPCCPD2012 on its workbook + marking on the workbook |
| SLIT | Trainer | A trainer of another intake opens the marking view: refused | PASS | assessments.spec |
| SLIT | Admin | Copy an assessment, preview as learner, progress bar, unit mapping | PASS (MOCKED) | assessments.spec; the AI answer is MOCKED |
| SLIT | Student | Failed save, no internet and an expired sign-in never show Saved; two starts at once give one attempt | PASS | assessments.spec: autosave, ASM-OPEN-RACE |

## Application
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | student | signing an application sent to the student, also with action required | PASS | browser, SIGN-BUTTON-AWAITING; found: the privacy notice lay under the application window and could not be pressed (main too), fixed |
| SLIT | Student | Upload all documents at once, each read and attached; only the missing ones asked; card view | PASS (MOCKED) | regression.spec bulk documents; the reading service is MOCKED |

## Continuous enrolment
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | - | "This batch is full": the step run 107 times on the older code (8 whole suite runs, 99 shortened) | PASS | never appeared by itself; 1 more run with the tie forced on purpose shows it; the first class stood at 4 of 5 each time |

## Platform
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| New RTO | Platform Super Admin, RTO Admin | Create an RTO, first administrator signs in, a part off and on, suspend, reactivate, change organisation | PASS | multi-tenant.spec PLATFORM, lab |

## Qualification
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | Admin | List, detail, defer with a PRISMS task, edit dates with a reason, student folder, application card | PASS | qualification.spec:21 |

## Desktop app
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| - | - | Unit checks of the app | PASS | 24 passed; the signed-installer check is NOT RUN (needs a signed installer) |
| Harbour | trainer | First start asks for the organisation; a wrong address, an outside site and a suspended organisation are refused; Harbour is found with its own name and logo | PASS | test build of 1.1.0 (Skyline Lab) against the BRANCH, real window |
| Harbour | trainer | Sign in, link, punch in (no location: reason to the manager), break, end break, activity, screenshot, punch out | PASS | the server holds the same punches in order; picture stored under Harbour; the test build pictures only its own windows |
| Harbour | trainer | No internet: punch out kept and sent later with its real time | PASS | 1 punch waiting, 0 after the connection came back |
| Harbour | trainer | Crash and restart while punched in | PASS | came back by itself in seconds, still punched in from the same time |
| Harbour, Outback | trainer | Change organisation: refused while punched in, then Harbour to Outback | PASS | old link ended on the server, new secret, old sign-in gone |
| Outback | trainer | Organisation suspended and switched on again while the app runs | PASS | window: This organisation is paused; nothing recorded; carries on after it is active |
| SLIT, Harbour, Outback | trainer | Requests of version 1.0.6 without any organisation | PASS | scripts/multi-tenant/desktop-check.mjs 18 of 18 on the BRANCH |
| - | - | Test installer installs and removes Skyline Lab beside the real app | PASS | the real Skyline: same files, start entry and data before and after |
| - | - | cargo test | PASS | 24 passed, 1 left out (needs a signed installer) |

## Speed
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| made-up | Admin | 20 most used screens and 3 saves timed on main and here, 500 students, best of 4 | PASS | here quicker in 20 of 21 reads, equal in employees; main: applications list 7.4 s here 0.2 s; dashboard 2.1 s here 0.1 s; two lists were slower (Qualifications, Invoices), fixed by 20270302210000 |
| made-up | Admin | The same with 2,000 students | PASS | Qualifications 1,243 to 62 ms; Applications 5,843 to 415 ms; Invoices 693 to 15 ms; main gives up after 60 s on Applications |
| made-up | Admin | Placing a student with a new batch (360 classes) | PASS | here 7.2 s, main 7.3 s; with 20,000 other classes here 8.9 s, main 11.9 s (20270302220000) |

## Lists
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| made-up | Admin | Applications, Qualifications and Invoices lists before and after the quicker versions | PASS | 10 comparisons (pages, searches, statuses, sort orders) identical |

## Placement
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | - | continuous_enrolment, studio_relations, bring_a_friend after 20270302220000 | PASS | 839, 449, 165 |

## Screens
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT, Harbour, Outback | trainer, employee, student, agent, consultant, editor, platform | Every screen of each role, with tabs and phone width (14 walks, 454 screens on the BRANCH) | PASS | found and fixed: Trainer workspace refused trainers without a CMS account (main too); 26 of an editor's 50 menu items led back to the start page (main too); a student was listed as a consultant of the agency (main too); SLIT's RTO number on every organisation's Set a new password page; long email wider than a phone (main too); refused requests on Bookings (main too) |
| SLIT, Harbour, Outback | Admin | Every admin screen and tab on the final code | PASS | BRANCH, 181, 165 and 215 screens: no error, no failed request, no endless loading, no SLIT wording in the other two |
| SLIT, Harbour, Outback | visitor, trainer, employee, consultant, agency admin, student | Every screen of each role on the final code | PASS | BRANCH: no error, no SLIT wording in the other two |
| all | Platform Super Admin | Every platform screen on the final code | PASS | BRANCH, clean |
| SLIT, Harbour, Outback | RTO Manager who is an Editor | Every page of the menu opens with its own content, without an error or another organisation's name | PASS | journeys.spec RTO Manager, in the lab at all three |

## Integration (local, mocks)
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| two new organisations | visitor | Chatbot of two organisations: answers, cache, course lists, index, documents, unknown address, another website's name | PASS (MOCKED) | 21 of 21, MOCKED AI provider; found and fixed: a question naming another website than its own was answered (main refuses it) |
| SLIT | applicant, HR | Staff wizard from first page to HR | PASS (MOCKED) | 52 of 52, MOCKED email, address search and document reader |
| SLIT | applicant, HR | staff-lab commands apply, onboard, emails, offer, activate, retention, flow, signing | FAIL | the same lines fail on main's code: these tests are older than later decisions (bank details at the offer, one certificate, wizard); the same journeys pass in the browser set and the database suites |
| SLIT | HR | staff-lab command holidays | FAIL | the mock knows 2026 and 2027 only, and the sync now asks for 2027 and 2028; fails on main too; the rules pass in hrms_time_leave |

## Student
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT (lab) | Student under 18, parent | GUARDIAN-SIGNS: the student signs, names a parent; the parent opens the link on a phone, gives the code, ticks and signs; only then submitted | PASS (MOCKED) | browser run Z5c; a wrong code, the student's own email and a second opening are refused; the email itself is MOCKED, its content checked in connections-mock |

## Connections
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| other RTO (made up) | Student, parent | Invitation, parent's link and code emails for an organisation without a logo or web address in its rule | PASS (MOCKED) | connections-mock.ts: sent, own name only, link to its own address |

## Document Studio
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT, Harbour | Admin | A student letter issued on the BRANCH | PASS | each got its own number SL-2027-00001, its own name, logo and details; the SLIT letter checks valid only at SLIT's address |
| Outback | Admin | A student letter issued on the BRANCH | NOT RUN | the demo student has no Qualification there; the same journey passes for Outback in the lab |

## Real services
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| all | - | Real Stripe, Postmark, ClickSend, USI, Azure, Microsoft 365 and Xero | NOT RUN | no live calls were allowed; stand-ins were used |

## The 11 journeys
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | Admin, visitor | 1 Course: create, units, hours, fees, calendar, holidays, payment plan, publish, seen on the website | PASS (MOCKED) | journeys.spec course (Training.gov.au is a stand-in); intakes: regression.spec course intakes |
| SLIT | Admin, agency admin, referee, consultant | 2 Agency: application, referee, agreement signed, staff approval, consultant invited and signed in | PASS (MOCKED) | qualification.spec agents (form and agreement signed on a phone, a referee answers and signs, staff approve, the agreement is countersigned) and journeys.spec agency; email is a stand-in |
| SLIT | Student, consultant, Admin | 3 Application: draft, documents, student signature, submit, action required, offer letter, accept, initial payment | PASS (MOCKED) | regression.spec: bulk documents, SIGN-BUTTON-AWAITING, AGENCY-RESUBMIT, offer signing, initial payment (Stripe and email are stand-ins) |
| SLIT | Student, trainer, Admin | 4 Student: CoE / VoE, induction, batches, timetable, attendance | PASS | regression.spec: status flow, INDUCTION-SETUP-COMPLETE, Inductions; journeys.spec classes (trainer marks on a phone, student sees 50 % and the next class); PreReq and regular places also in continuous_enrolment.sql |
| SLIT | Student, trainer, Admin | 5 Assessment: submit, mark, Not Yet Satisfactory, resubmit, Satisfactory, office use, certificate | PASS | assessments.spec: marking, ASM-THREE-ATTEMPTS, office use drawn and confirmed by an Admin, then Competent for the student; journeys.spec certificate: issued, signed PDF stored, seen by the student, checked by a visitor |
| SLIT | Admin, CEO, accountant, agency | 6 Finance: plan, edit, approval, instalments, invoice, scholarship, refund, commission | PASS (MOCKED) | journeys.spec finance (invoice, payment, refund approved and paid, receipt) and credit note, commissions.spec 12 tests, regression.spec initial payment and Overview approvals; scholarship in student_payments.sql |
| SLIT | Applicant, employee, manager, Admin | 7 HR: job form, onboarding, employee, leave, punch in and out, timesheet, Xero export | PASS (MOCKED) | staff-registration.spec, staff-admin.spec, hrms.spec 32 tests, attendance.spec 17 tests (Xero and email are stand-ins) |
| SLIT | Admin, student | 8 Document Studio: logo, header, letterhead version, template, issued letter; issued documents do not change | PASS | regression.spec STUDIO-RELATIONS, NEW-VERSION-FIRST, CHANGE-LOG; qualification.spec five designs; journeys.spec student letter; issued copies compared before and after |
| SLIT | Admin | 9 Compliance: values, overview, AVETMISS files, policies, registers | PASS | journeys.spec compliance, regression.spec COMPLIANCE-VALUES, STUDIO-COMPLIANCE, POLICY-READY; AVETMISS files in avetmiss_nat.sql |
| SLIT | Admin, student, visitor, trainer | 10 Communication Hub, support tickets, Social, student board, bookings, career tools, digital cards, assistant | PASS (MOCKED) | student-support.spec, journeys.spec student (enquiry, Social screens, digital card), regression.spec assistants; board and bookings by every-screen walks and student_board.sql; posting, AI and email are stand-ins |
| SLIT | Platform Super Admin, Admin | 11 Platform: create an RTO, first admin login, module off and on, suspend, reactivate, change organisation | PASS (MOCKED) | multi-tenant.spec PLATFORM, started from this RTO's address; suspend and reactivate also on the BRANCH with Outback |
| Harbour | Admin, visitor | 1 Course: create, units, hours, fees, calendar, holidays, payment plan, publish, seen on the website | PASS (MOCKED) | journeys.spec course (Training.gov.au is a stand-in); intakes: regression.spec course intakes |
| Harbour | Admin, agency admin, referee, consultant | 2 Agency: application, referee, agreement signed, staff approval, consultant invited and signed in | PASS (MOCKED) | qualification.spec agents (form and agreement signed on a phone, a referee answers and signs, staff approve, the agreement is countersigned) and journeys.spec agency; email is a stand-in |
| Harbour | Student, consultant, Admin | 3 Application: draft, documents, student signature, submit, action required, offer letter, accept, initial payment | PASS (MOCKED) | regression.spec: bulk documents, SIGN-BUTTON-AWAITING, AGENCY-RESUBMIT, offer signing, initial payment (Stripe and email are stand-ins) |
| Harbour | Student, trainer, Admin | 4 Student: CoE / VoE, induction, batches, timetable, attendance | PASS | regression.spec: status flow, INDUCTION-SETUP-COMPLETE, Inductions; journeys.spec classes (trainer marks on a phone, student sees 50 % and the next class); PreReq and regular places also in continuous_enrolment.sql |
| Harbour | Student, trainer, Admin | 5 Assessment: submit, mark, Not Yet Satisfactory, resubmit, Satisfactory, office use, certificate | PASS | assessments.spec: marking, ASM-THREE-ATTEMPTS, office use drawn and confirmed by an Admin, then Competent for the student; journeys.spec certificate: issued, signed PDF stored, seen by the student, checked by a visitor |
| Harbour | Admin, CEO, accountant, agency | 6 Finance: plan, edit, approval, instalments, invoice, scholarship, refund, commission | PASS (MOCKED) | journeys.spec finance (invoice, payment, refund approved and paid, receipt) and credit note, commissions.spec 12 tests, regression.spec initial payment and Overview approvals; scholarship in student_payments.sql |
| Harbour | Applicant, employee, manager, Admin | 7 HR: job form, onboarding, employee, leave, punch in and out, timesheet, Xero export | PASS (MOCKED) | staff-registration.spec, staff-admin.spec, hrms.spec 32 tests, attendance.spec 17 tests (Xero and email are stand-ins) |
| Harbour | Admin, student | 8 Document Studio: logo, header, letterhead version, template, issued letter; issued documents do not change | PASS | regression.spec STUDIO-RELATIONS, NEW-VERSION-FIRST, CHANGE-LOG; qualification.spec five designs; journeys.spec student letter; issued copies compared before and after |
| Harbour | Admin | 9 Compliance: values, overview, AVETMISS files, policies, registers | PASS | journeys.spec compliance, regression.spec COMPLIANCE-VALUES, STUDIO-COMPLIANCE, POLICY-READY; AVETMISS files in avetmiss_nat.sql |
| Harbour | Admin, student, visitor, trainer | 10 Communication Hub, support tickets, Social, student board, bookings, career tools, digital cards, assistant | PASS (MOCKED) | student-support.spec, journeys.spec student (enquiry, Social screens, digital card), regression.spec assistants; board and bookings by every-screen walks and student_board.sql; posting, AI and email are stand-ins |
| Harbour | Platform Super Admin, Admin | 11 Platform: create an RTO, first admin login, module off and on, suspend, reactivate, change organisation | PASS (MOCKED) | multi-tenant.spec PLATFORM, started from this RTO's address; suspend and reactivate also on the BRANCH with Outback |
| Outback | Admin, visitor | 1 Course: create, units, hours, fees, calendar, holidays, payment plan, publish, seen on the website | PASS (MOCKED) | journeys.spec course (Training.gov.au is a stand-in); intakes: regression.spec course intakes |
| Outback | Admin, agency admin, referee, consultant | 2 Agency: application, referee, agreement signed, staff approval, consultant invited and signed in | PASS (MOCKED) | qualification.spec agents (form and agreement signed on a phone, a referee answers and signs, staff approve, the agreement is countersigned) and journeys.spec agency; email is a stand-in |
| Outback | Student, consultant, Admin | 3 Application: draft, documents, student signature, submit, action required, offer letter, accept, initial payment | PASS (MOCKED) | regression.spec: bulk documents, SIGN-BUTTON-AWAITING, AGENCY-RESUBMIT, offer signing, initial payment (Stripe and email are stand-ins) |
| Outback | Student, trainer, Admin | 4 Student: CoE / VoE, induction, batches, timetable, attendance | PASS | regression.spec: status flow, INDUCTION-SETUP-COMPLETE, Inductions; journeys.spec classes (trainer marks on a phone, student sees 50 % and the next class); PreReq and regular places also in continuous_enrolment.sql |
| Outback | Student, trainer, Admin | 5 Assessment: submit, mark, Not Yet Satisfactory, resubmit, Satisfactory, office use, certificate | PASS | assessments.spec: marking, ASM-THREE-ATTEMPTS, office use drawn and confirmed by an Admin, then Competent for the student; journeys.spec certificate: issued, signed PDF stored, seen by the student, checked by a visitor |
| Outback | Admin, CEO, accountant, agency | 6 Finance: plan, edit, approval, instalments, invoice, scholarship, refund, commission | PASS (MOCKED) | journeys.spec finance (invoice, payment, refund approved and paid, receipt) and credit note, commissions.spec 12 tests, regression.spec initial payment and Overview approvals; scholarship in student_payments.sql |
| Outback | Applicant, employee, manager, Admin | 7 HR: job form, onboarding, employee, leave, punch in and out, timesheet, Xero export | PASS (MOCKED) | staff-registration.spec, staff-admin.spec, hrms.spec 32 tests, attendance.spec 17 tests (Xero and email are stand-ins) |
| Outback | Admin, student | 8 Document Studio: logo, header, letterhead version, template, issued letter; issued documents do not change | PASS | regression.spec STUDIO-RELATIONS, NEW-VERSION-FIRST, CHANGE-LOG; qualification.spec five designs; journeys.spec student letter; issued copies compared before and after |
| Outback | Admin | 9 Compliance: values, overview, AVETMISS files, policies, registers | PASS | journeys.spec compliance, regression.spec COMPLIANCE-VALUES, STUDIO-COMPLIANCE, POLICY-READY; AVETMISS files in avetmiss_nat.sql |
| Outback | Admin, student, visitor, trainer | 10 Communication Hub, support tickets, Social, student board, bookings, career tools, digital cards, assistant | PASS (MOCKED) | student-support.spec, journeys.spec student (enquiry, Social screens, digital card), regression.spec assistants; board and bookings by every-screen walks and student_board.sql; posting, AI and email are stand-ins |
| Outback | Platform Super Admin, Admin | 11 Platform: create an RTO, first admin login, module off and on, suspend, reactivate, change organisation | PASS (MOCKED) | multi-tenant.spec PLATFORM, started from this RTO's address; suspend and reactivate also on the BRANCH with Outback |

## Guardian
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| SLIT | Student under 18, parent | A parent opens the link, gives the code, reads and signs; only then the application is submitted | PASS (MOCKED) | regression.spec GUARDIAN-SIGNS; the code email is a stand-in |
| Harbour | Student under 18, parent | A parent opens the link, gives the code, reads and signs; only then the application is submitted | PASS (MOCKED) | regression.spec GUARDIAN-SIGNS; the code email is a stand-in |
| Outback | Student under 18, parent | A parent opens the link, gives the code, reads and signs; only then the application is submitted | PASS (MOCKED) | regression.spec GUARDIAN-SIGNS; the code email is a stand-in |

## Browser: Platform
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | PLATFORM: an organisation is set up, its first administrator signs in, a part goes off and on, it is suspended | PASS | browser run ZO_multi-tenant, multi-tenant.spec.ts |
| Outback | as the test signs in | SLOW-START: while the CMS is still loading, the screen already says this organisation's name and never another | PASS | browser run ZO_multi-tenant, multi-tenant.spec.ts |
| SLIT | as the test signs in | PLATFORM: an organisation is set up, its first administrator signs in, a part goes off and on, it is suspended | PASS | browser run ZS_multi-tenant, multi-tenant.spec.ts |
| SLIT | as the test signs in | SLOW-START: while the CMS is still loading, the screen already says this organisation's name and never another | PASS | browser run ZS_multi-tenant, multi-tenant.spec.ts |
| Harbour | as the test signs in | PLATFORM: an organisation is set up, its first administrator signs in, a part goes off and on, it is suspended | PASS | browser run ZH_multi-tenant, multi-tenant.spec.ts |
| Harbour | as the test signs in | SLOW-START: while the CMS is still loading, the screen already says this organisation's name and never another | PASS | browser run ZH_multi-tenant, multi-tenant.spec.ts |

## Browser: Staff security
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | a link only opens its own person: another person's document is refused, a guessed link gets the neutral 403 | PASS | browser run ZO_staff-security, staff-security.spec.ts |
| Outback | as the test signs in | hr functions are not reachable from the browser: anon and signed-in users get nothing | PASS | browser run ZO_staff-security, staff-security.spec.ts |
| Outback | as the test signs in | staff-admin answers only administrators; the retention purge only the scheduled job | PASS | browser run ZO_staff-security, staff-security.spec.ts |
| SLIT | as the test signs in | a link only opens its own person: another person's document is refused, a guessed link gets the neutral 403 | PASS | browser run ZS_staff-security, staff-security.spec.ts |
| SLIT | as the test signs in | hr functions are not reachable from the browser: anon and signed-in users get nothing | PASS | browser run ZS_staff-security, staff-security.spec.ts |
| SLIT | as the test signs in | staff-admin answers only administrators; the retention purge only the scheduled job | PASS | browser run ZS_staff-security, staff-security.spec.ts |
| Harbour | as the test signs in | a link only opens its own person: another person's document is refused, a guessed link gets the neutral 403 | PASS | browser run ZH_staff-security, staff-security.spec.ts |
| Harbour | as the test signs in | hr functions are not reachable from the browser: anon and signed-in users get nothing | PASS | browser run ZH_staff-security, staff-security.spec.ts |
| Harbour | as the test signs in | staff-admin answers only administrators; the retention purge only the scheduled job | PASS | browser run ZH_staff-security, staff-security.spec.ts |

## Browser: Staff job form
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | An applicant without a job: Enroll now offers no staff form; one full journey from the document link to My HR | PASS (MOCKED) | browser run ZO_staff-registration, staff-registration.spec.ts |
| Outback | as the test signs in | the Careers form: a fake resume is refused, and an address that already applied is told so (owner decision 202 | PASS (MOCKED) | browser run ZO_staff-registration, staff-registration.spec.ts |
| Outback | as the test signs in | an unknown or used onboarding link shows 'This link cannot be used' | PASS (MOCKED) | browser run ZO_staff-registration, staff-registration.spec.ts |
| Outback | as the test signs in | Careers: the same no-login form with the job, then Candidates (shortlist, interview, selected, hire and send d | PASS (MOCKED) | browser run ZO_staff-registration, staff-registration.spec.ts |
| Outback | as the test signs in | onboarding wizard on a phone: required documents, checks on the field, address search with typing as the fallb | PASS (MOCKED) | browser run ZO_staff-registration, staff-registration.spec.ts |
| SLIT | as the test signs in | An applicant without a job: Enroll now offers no staff form; one full journey from the document link to My HR | PASS (MOCKED) | browser run ZS_staff-registration, staff-registration.spec.ts |
| SLIT | as the test signs in | the Careers form: a fake resume is refused, and an address that already applied is told so (owner decision 202 | PASS (MOCKED) | browser run ZS_staff-registration, staff-registration.spec.ts |
| SLIT | as the test signs in | an unknown or used onboarding link shows 'This link cannot be used' | PASS (MOCKED) | browser run ZS_staff-registration, staff-registration.spec.ts |
| SLIT | as the test signs in | Careers: the same no-login form with the job, then Candidates (shortlist, interview, selected, hire and send d | PASS (MOCKED) | browser run ZS_staff-registration, staff-registration.spec.ts |
| SLIT | as the test signs in | onboarding wizard on a phone: required documents, checks on the field, address search with typing as the fallb | PASS (MOCKED) | browser run ZS_staff-registration, staff-registration.spec.ts |
| Harbour | as the test signs in | An applicant without a job: Enroll now offers no staff form; one full journey from the document link to My HR | PASS (MOCKED) | browser run ZH_staff-registration, staff-registration.spec.ts |
| Harbour | as the test signs in | the Careers form: a fake resume is refused, and an address that already applied is told so (owner decision 202 | PASS (MOCKED) | browser run ZH_staff-registration, staff-registration.spec.ts |
| Harbour | as the test signs in | an unknown or used onboarding link shows 'This link cannot be used' | PASS (MOCKED) | browser run ZH_staff-registration, staff-registration.spec.ts |
| Harbour | as the test signs in | Careers: the same no-login form with the job, then Candidates (shortlist, interview, selected, hire and send d | PASS (MOCKED) | browser run ZH_staff-registration, staff-registration.spec.ts |
| Harbour | as the test signs in | onboarding wizard on a phone: required documents, checks on the field, address search with typing as the fallb | PASS (MOCKED) | browser run ZH_staff-registration, staff-registration.spec.ts |

## Browser: Support, board, bookings
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | a student asks for support with both areas and a file; nobody outside Student Support sees it | PASS | browser run ZO_student-support, student-support.spec.ts |
| Outback | as the test signs in | staff confirm the request, link the second one, record the support, export, close and reopen | PASS | browser run ZO_student-support, student-support.spec.ts |
| Outback | as the test signs in | the student sees the shared update and the outcome, not the note; the file opens | PASS | browser run ZO_student-support, student-support.spec.ts |
| Outback | as the test signs in | a case raised by staff from the profile, and a message of the profile added to it | PASS | browser run ZO_student-support, student-support.spec.ts |
| Outback | as the test signs in | staff without the permission do not open the register; with it they do | PASS | browser run ZO_student-support, student-support.spec.ts |
| SLIT | as the test signs in | a student asks for support with both areas and a file; nobody outside Student Support sees it | PASS | browser run ZS_student-support, student-support.spec.ts |
| SLIT | as the test signs in | staff confirm the request, link the second one, record the support, export, close and reopen | PASS | browser run ZS_student-support, student-support.spec.ts |
| SLIT | as the test signs in | the student sees the shared update and the outcome, not the note; the file opens | PASS | browser run ZS_student-support, student-support.spec.ts |
| SLIT | as the test signs in | a case raised by staff from the profile, and a message of the profile added to it | PASS | browser run ZS_student-support, student-support.spec.ts |
| SLIT | as the test signs in | staff without the permission do not open the register; with it they do | PASS | browser run ZS_student-support, student-support.spec.ts |
| Harbour | as the test signs in | a student asks for support with both areas and a file; nobody outside Student Support sees it | PASS | browser run ZH_student-support, student-support.spec.ts |
| Harbour | as the test signs in | staff confirm the request, link the second one, record the support, export, close and reopen | PASS | browser run ZH_student-support, student-support.spec.ts |
| Harbour | as the test signs in | the student sees the shared update and the outcome, not the note; the file opens | PASS | browser run ZH_student-support, student-support.spec.ts |
| Harbour | as the test signs in | a case raised by staff from the profile, and a message of the profile added to it | PASS | browser run ZH_student-support, student-support.spec.ts |
| Harbour | as the test signs in | staff without the permission do not open the register; with it they do | PASS | browser run ZH_student-support, student-support.spec.ts |

## Browser: Journeys, start to finish
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | course: from Training.gov.au through hours, calendar, holidays, fees and payment plan to Published, then on th | PASS (MOCKED) | browser run ZO_journeys, journeys.spec.ts |
| Outback | as the test signs in | agency: a consultant is invited, chooses a password, signs in and sees their own workspace only | PASS (MOCKED) | browser run ZO_journeys, journeys.spec.ts |
| Outback | as the test signs in | finance: an invoice, its payment, a refund request assessed, approved by the CEO and paid; the receipt shows w | PASS (MOCKED) | browser run ZO_r1, journeys.spec.ts |
| Outback | as the test signs in | compliance: a problem's link opens the AVETMISS settings, every organisation sees and changes its own rules, a | PASS | browser run ZO_r1, journeys.spec.ts |
| Outback | as the test signs in | student: a letter with its own number that anyone can check; a visitor's enquiry reaches the staff; a digital  | PASS | browser run ZO_journeys, journeys.spec.ts |
| Outback | as the test signs in | credit note: drafted by an Admin, approved by the CEO, then the invoice asks for less and the number is this o | PASS | browser run ZO_journeys, journeys.spec.ts |
| Outback | as the test signs in | RTO Manager: every page of the menu opens with its own content, no error, no other organisation's name | PASS | browser run ZO_r2, journeys.spec.ts |
| Outback | as the test signs in | certificate: issued when every unit is done, its PDF signed and stored, seen by the student, checked by a visi | PASS | browser run ZO_journeys, journeys.spec.ts |
| Outback | as the test signs in | classes: a trainer finishes yesterday's and today's register on a phone; the student sees the marks and the ne | PASS | browser run ZO_journeys, journeys.spec.ts |
| SLIT | as the test signs in | course: from Training.gov.au through hours, calendar, holidays, fees and payment plan to Published, then on th | PASS (MOCKED) | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | agency: a consultant is invited, chooses a password, signs in and sees their own workspace only | PASS (MOCKED) | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | finance: an invoice, its payment, a refund request assessed, approved by the CEO and paid; the receipt shows w | PASS (MOCKED) | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | compliance: a problem's link opens the AVETMISS settings, every organisation sees and changes its own rules, a | PASS | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | student: a letter with its own number that anyone can check; a visitor's enquiry reaches the staff; a digital  | PASS | browser run ZS_r3, journeys.spec.ts |
| SLIT | as the test signs in | credit note: drafted by an Admin, approved by the CEO, then the invoice asks for less and the number is this o | PASS | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | RTO Manager: every page of the menu opens with its own content, no error, no other organisation's name | PASS | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | certificate: issued when every unit is done, its PDF signed and stored, seen by the student, checked by a visi | PASS | browser run ZS_journeys, journeys.spec.ts |
| SLIT | as the test signs in | classes: a trainer finishes yesterday's and today's register on a phone; the student sees the marks and the ne | PASS | browser run ZS_journeys, journeys.spec.ts |
| Harbour | as the test signs in | course: from Training.gov.au through hours, calendar, holidays, fees and payment plan to Published, then on th | PASS (MOCKED) | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | agency: a consultant is invited, chooses a password, signs in and sees their own workspace only | PASS (MOCKED) | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | finance: an invoice, its payment, a refund request assessed, approved by the CEO and paid; the receipt shows w | PASS (MOCKED) | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | compliance: a problem's link opens the AVETMISS settings, every organisation sees and changes its own rules, a | PASS | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | student: a letter with its own number that anyone can check; a visitor's enquiry reaches the staff; a digital  | PASS | browser run ZH_r1, journeys.spec.ts |
| Harbour | as the test signs in | credit note: drafted by an Admin, approved by the CEO, then the invoice asks for less and the number is this o | PASS | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | RTO Manager: every page of the menu opens with its own content, no error, no other organisation's name | PASS | browser run ZH_r7, journeys.spec.ts |
| Harbour | as the test signs in | certificate: issued when every unit is done, its PDF signed and stored, seen by the student, checked by a visi | PASS | browser run ZH_journeys, journeys.spec.ts |
| Harbour | as the test signs in | classes: a trainer finishes yesterday's and today's register on a phone; the student sees the marks and the ne | PASS | browser run ZH_r1, journeys.spec.ts |

## Browser: Qualifications and forms
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | an Enrolled application's Qualification: list, detail, defer with a PRISMS task, student tab and application c | PASS (MOCKED) | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | COURSE-END-DATE: a longer timetable shows the last class and never moves the end; start and correction from Ed | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | Take action: bottom sheet at 390px, dropdown inside the viewport at 1280px | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | student, agent and admin see the Signed card; nobody can change the answers | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | the standard form is the default; preview with a sample application; make another default | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | an Admin confirms a new document: scan, Word, same file, added / removed / renamed, protected, two editors, AI | PASS (MOCKED) | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | the enrolment form keeps its design: not in Rebuild all, rebuilt alone only after a comparison, a new question | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | rebuilding a letter: a Student Initial blank only on the Letter of Offer, and never a second footer line | PASS (MOCKED) | browser run ZO_dev, qualification.spec.ts |
| Outback | as the test signs in | a version number typed in a footer is offered as the document's real version, and the preview prints it | PASS (MOCKED) | browser run ZO_dev, qualification.spec.ts |
| Outback | as the test signs in | the agent, the student and SLIT get the new questions; a started application keeps its own; moved by an Admin | PASS | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | agents: added questions before sending, for the agency (390 px) and a referee; removed ones go; an unsigned on | PASS (MOCKED) | browser run ZO_qualification, qualification.spec.ts |
| Outback | as the test signs in | five designs (Classic, Modern, Minimal, Bold, Formal), each passing the checks; Select all; applied as new ver | PASS | browser run ZO_qualification, qualification.spec.ts |
| SLIT | as the test signs in | an Enrolled application's Qualification: list, detail, defer with a PRISMS task, student tab and application c | PASS (MOCKED) | browser run ZS_r4, qualification.spec.ts |
| SLIT | as the test signs in | COURSE-END-DATE: a longer timetable shows the last class and never moves the end; start and correction from Ed | PASS | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | Take action: bottom sheet at 390px, dropdown inside the viewport at 1280px | PASS | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | student, agent and admin see the Signed card; nobody can change the answers | PASS | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | the standard form is the default; preview with a sample application; make another default | PASS | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | an Admin confirms a new document: scan, Word, same file, added / removed / renamed, protected, two editors, AI | PASS (MOCKED) | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | the enrolment form keeps its design: not in Rebuild all, rebuilt alone only after a comparison, a new question | PASS | browser run ZS_qualification, qualification.spec.ts |
| SLIT | as the test signs in | rebuilding a letter: a Student Initial blank only on the Letter of Offer, and never a second footer line | PASS (MOCKED) | browser run ZS_dev, qualification.spec.ts |
| SLIT | as the test signs in | a version number typed in a footer is offered as the document's real version, and the preview prints it | PASS (MOCKED) | browser run ZS_dev, qualification.spec.ts |
| SLIT | as the test signs in | the agent, the student and SLIT get the new questions; a started application keeps its own; moved by an Admin | PASS | browser run ZS_r5, qualification.spec.ts |
| SLIT | as the test signs in | agents: added questions before sending, for the agency (390 px) and a referee; removed ones go; an unsigned on | PASS (MOCKED) | browser run ZS_r5, qualification.spec.ts |
| SLIT | as the test signs in | five designs (Classic, Modern, Minimal, Bold, Formal), each passing the checks; Select all; applied as new ver | PASS | browser run ZS_qualification, qualification.spec.ts |
| Harbour | as the test signs in | an Enrolled application's Qualification: list, detail, defer with a PRISMS task, student tab and application c | PASS (MOCKED) | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | COURSE-END-DATE: a longer timetable shows the last class and never moves the end; start and correction from Ed | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | Take action: bottom sheet at 390px, dropdown inside the viewport at 1280px | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | student, agent and admin see the Signed card; nobody can change the answers | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | the standard form is the default; preview with a sample application; make another default | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | an Admin confirms a new document: scan, Word, same file, added / removed / renamed, protected, two editors, AI | PASS (MOCKED) | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | the enrolment form keeps its design: not in Rebuild all, rebuilt alone only after a comparison, a new question | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | rebuilding a letter: a Student Initial blank only on the Letter of Offer, and never a second footer line | PASS (MOCKED) | browser run ZH_dev, qualification.spec.ts |
| Harbour | as the test signs in | a version number typed in a footer is offered as the document's real version, and the preview prints it | PASS (MOCKED) | browser run ZH_dev, qualification.spec.ts |
| Harbour | as the test signs in | the agent, the student and SLIT get the new questions; a started application keeps its own; moved by an Admin | PASS | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | agents: added questions before sending, for the agency (390 px) and a referee; removed ones go; an unsigned on | PASS (MOCKED) | browser run ZH_qualification, qualification.spec.ts |
| Harbour | as the test signs in | five designs (Classic, Modern, Minimal, Bold, Formal), each passing the checks; Select all; applied as new ver | PASS | browser run ZH_r2, qualification.spec.ts |

## Browser: Commissions
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | SLIT: the Commissions page shows the agency, its rate and the batch sent for approval | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | RTO Manager who is a CMS Editor: opens Commissions and a batch drawer, also over another screen | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | agency drawer: badges, setup checklist, tabs, tiles that open the report, visibility switches | PASS | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | ADDRESS-UNIT-EVERYWHERE: an agency branch keeps the unit before the street, once | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | agency administrator: Commissions in the menu, reviews the CB and approves it (the batch locks) | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | agency accountant: lands on Commissions, sees only Commissions and Support tickets, other pages lead back | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | consultant: the Agency hub has no batches, payments or bank details | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | agreement renewal: the reminder's Send renewal opens the P06 step with the period; progress, Cancel | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | an agency whose agreement ended cannot start a new application (clear message) | PASS | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | student record: the Commission tab shows the agency, the Standard 4 decision and the commission | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | PAYMENTS-LAYOUT: the Payments tab shows Non-tuition fees, Tuition fees (payment plan), then Other fees | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| Outback | as the test signs in | payment plans: the library plan has no commission setting (SCOPE-END); the CEO turns an instalment off with a  | PASS (MOCKED) | browser run ZO_commissions, commissions.spec.ts |
| SLIT | as the test signs in | SLIT: the Commissions page shows the agency, its rate and the batch sent for approval | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | RTO Manager who is a CMS Editor: opens Commissions and a batch drawer, also over another screen | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | agency drawer: badges, setup checklist, tabs, tiles that open the report, visibility switches | PASS | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | ADDRESS-UNIT-EVERYWHERE: an agency branch keeps the unit before the street, once | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | agency administrator: Commissions in the menu, reviews the CB and approves it (the batch locks) | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | agency accountant: lands on Commissions, sees only Commissions and Support tickets, other pages lead back | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | consultant: the Agency hub has no batches, payments or bank details | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | agreement renewal: the reminder's Send renewal opens the P06 step with the period; progress, Cancel | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | an agency whose agreement ended cannot start a new application (clear message) | PASS | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | student record: the Commission tab shows the agency, the Standard 4 decision and the commission | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | PAYMENTS-LAYOUT: the Payments tab shows Non-tuition fees, Tuition fees (payment plan), then Other fees | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| SLIT | as the test signs in | payment plans: the library plan has no commission setting (SCOPE-END); the CEO turns an instalment off with a  | PASS (MOCKED) | browser run ZS_commissions, commissions.spec.ts |
| Harbour | as the test signs in | SLIT: the Commissions page shows the agency, its rate and the batch sent for approval | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | RTO Manager who is a CMS Editor: opens Commissions and a batch drawer, also over another screen | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | agency drawer: badges, setup checklist, tabs, tiles that open the report, visibility switches | PASS | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | ADDRESS-UNIT-EVERYWHERE: an agency branch keeps the unit before the street, once | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | agency administrator: Commissions in the menu, reviews the CB and approves it (the batch locks) | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | agency accountant: lands on Commissions, sees only Commissions and Support tickets, other pages lead back | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | consultant: the Agency hub has no batches, payments or bank details | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | agreement renewal: the reminder's Send renewal opens the P06 step with the period; progress, Cancel | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | an agency whose agreement ended cannot start a new application (clear message) | PASS | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | student record: the Commission tab shows the agency, the Standard 4 decision and the commission | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | PAYMENTS-LAYOUT: the Payments tab shows Non-tuition fees, Tuition fees (payment plan), then Other fees | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |
| Harbour | as the test signs in | payment plans: the library plan has no commission setting (SCOPE-END); the CEO turns an instalment off with a  | PASS (MOCKED) | browser run ZH_commissions, commissions.spec.ts |

## Browser: Users and staff logins
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | Staff is its own sidebar group with Candidates, Employees and Jobs; the old and the Master Data addresses redi | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | Candidates: a manual candidate (no login) gets a resume through staff-admin; a decline without the email close | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | withdraw an offer: the dialog needs a note, the status goes back and the offer link stops working | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | deactivate and reactivate an Admin: asked about the admin access, which only comes back when it is given again | PASS | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | a staff offer asks its question before the letter is shown | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (desktop) | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (phone) | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | tabs, a failed rejection email with Retry, reopen and revoke, and a protected offer refused | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | Add employee: Send an offer emails nobody until the offer or the document link is sent, the same email or mobi | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | Employees > Onboarding: every person shows the stepper and the buttons of their stage (manual candidate, Caree | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | HRMS > Templates: create with placeholders, preview with a real employee, duplicate, archive, delete; closed t | PASS | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | Documents & Signatures: a document template with Header, Body and Footer, presets, a Word import with its fee  | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | FEES-SAFETY: opening the fees saves nothing, typed fees save by themselves, suggestion and no-tuition warning, | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | STAFF-USERS: one list of people, each kind once; access is a separate step with a reason; no login, duplicates | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: staff changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: trainer changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: agent changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: student changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: admin changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: a screen left open elsewhere goes to sign in; Website settings links to My account; five wron | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: the reset link, an Admin sends one without seeing it, inactive logins, and each person goes t | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| Outback | as the test signs in | CHANGE-PASSWORD: with two-step sign-in the code comes first; in Switch view it is locked on the screen and by  | PASS (MOCKED) | browser run ZO_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | Staff is its own sidebar group with Candidates, Employees and Jobs; the old and the Master Data addresses redi | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | Candidates: a manual candidate (no login) gets a resume through staff-admin; a decline without the email close | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | withdraw an offer: the dialog needs a note, the status goes back and the offer link stops working | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | deactivate and reactivate an Admin: asked about the admin access, which only comes back when it is given again | PASS | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | a staff offer asks its question before the letter is shown | PASS (MOCKED) | browser run ZS_r2, staff-admin.spec.ts |
| SLIT | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (desktop) | PASS (MOCKED) | browser run ZS_r1, staff-admin.spec.ts |
| SLIT | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (phone) | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | tabs, a failed rejection email with Retry, reopen and revoke, and a protected offer refused | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | Add employee: Send an offer emails nobody until the offer or the document link is sent, the same email or mobi | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | Employees > Onboarding: every person shows the stepper and the buttons of their stage (manual candidate, Caree | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | HRMS > Templates: create with placeholders, preview with a real employee, duplicate, archive, delete; closed t | PASS | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | Documents & Signatures: a document template with Header, Body and Footer, presets, a Word import with its fee  | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | FEES-SAFETY: opening the fees saves nothing, typed fees save by themselves, suggestion and no-tuition warning, | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | STAFF-USERS: one list of people, each kind once; access is a separate step with a reason; no login, duplicates | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: staff changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: trainer changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: agent changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: student changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: admin changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: a screen left open elsewhere goes to sign in; Website settings links to My account; five wron | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: the reset link, an Admin sends one without seeing it, inactive logins, and each person goes t | PASS (MOCKED) | browser run ZS_staff-admin, staff-admin.spec.ts |
| SLIT | as the test signs in | CHANGE-PASSWORD: with two-step sign-in the code comes first; in Switch view it is locked on the screen and by  | PASS (MOCKED) | browser run ZS_r2, staff-admin.spec.ts |
| Harbour | as the test signs in | Staff is its own sidebar group with Candidates, Employees and Jobs; the old and the Master Data addresses redi | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | Candidates: a manual candidate (no login) gets a resume through staff-admin; a decline without the email close | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | withdraw an offer: the dialog needs a note, the status goes back and the offer link stops working | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | deactivate and reactivate an Admin: asked about the admin access, which only comes back when it is given again | PASS | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | a staff offer asks its question before the letter is shown | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (desktop) | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (phone) | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | tabs, a failed rejection email with Retry, reopen and revoke, and a protected offer refused | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | Add employee: Send an offer emails nobody until the offer or the document link is sent, the same email or mobi | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | Employees > Onboarding: every person shows the stepper and the buttons of their stage (manual candidate, Caree | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | HRMS > Templates: create with placeholders, preview with a real employee, duplicate, archive, delete; closed t | PASS | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | Documents & Signatures: a document template with Header, Body and Footer, presets, a Word import with its fee  | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | FEES-SAFETY: opening the fees saves nothing, typed fees save by themselves, suggestion and no-tuition warning, | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | STAFF-USERS: one list of people, each kind once; access is a separate step with a reason; no login, duplicates | PASS (MOCKED) | browser run ZH_r3, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: staff changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: trainer changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: agent changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: student changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: admin changes their own; other devices are signed out; the email and the log | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: a screen left open elsewhere goes to sign in; Website settings links to My account; five wron | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: the reset link, an Admin sends one without seeing it, inactive logins, and each person goes t | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |
| Harbour | as the test signs in | CHANGE-PASSWORD: with two-step sign-in the code comes first; in Switch view it is locked on the screen and by  | PASS (MOCKED) | browser run ZH_staff-admin, staff-admin.spec.ts |

## Browser: Attendance and desktop
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | ONE-PUNCH: while attendance is off the old punch card works as before | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | an Admin switches attendance on, adds a division and a department | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | website: no location, outside, inside, breaks, and the same state on a phone | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | DESKTOP-LINK-FIX: an app that refuses or does not answer is shown with the reason and Try again; a browser sho | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | the desktop app's function: notice, link, recording, tray punches, screenshots, cancel | PASS (MOCKED) | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ONE-CONSENT: the app links and may record at once without asking, nobody is marked as accepted, and My profile | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ONE-PUNCH: an old punch still open is shown to the person and to HR, asked for and approved; outside waits for | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | the Admin screen: rows, filters, the day drawer, screenshots, and each view logged | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | a correction: asked by the person, decided by their manager; another manager is refused | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ATTENDANCE-APPROVALS: each reason form says what is missing, on a computer and on a phone with the keyboard op | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ATTENDANCE-APPROVALS: the Overview card, its drawer, the badge, an own request, a manager's team, and the pers | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ATTENDANCE-APPROVALS: the other HR forms use the same reason box, on a computer and at 390 px | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | an installer: uploaded by an Admin, downloaded by staff, never seen by a student; a cancelled computer | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | ATTENDANCE-TABLE: late, long break, no punch out, on leave, holiday; day, week, month, phone and dark | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | QR-TO-COMPUTER: a scan punches in signed in, signed out and after a two-step code, at 390 px; never twice, not | PASS (MOCKED) | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | QR-TO-COMPUTER: the board says starting, not started and no computer linked; the minutes to start are a settin | PASS | browser run ZO_attendance, attendance.spec.ts |
| Outback | as the test signs in | MENU-ONE-ACTIVE: every admin menu link has one active link and one open group | PASS | browser run ZO_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ONE-PUNCH: while attendance is off the old punch card works as before | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | an Admin switches attendance on, adds a division and a department | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | website: no location, outside, inside, breaks, and the same state on a phone | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | DESKTOP-LINK-FIX: an app that refuses or does not answer is shown with the reason and Try again; a browser sho | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | the desktop app's function: notice, link, recording, tray punches, screenshots, cancel | PASS (MOCKED) | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ONE-CONSENT: the app links and may record at once without asking, nobody is marked as accepted, and My profile | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ONE-PUNCH: an old punch still open is shown to the person and to HR, asked for and approved; outside waits for | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | the Admin screen: rows, filters, the day drawer, screenshots, and each view logged | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | a correction: asked by the person, decided by their manager; another manager is refused | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ATTENDANCE-APPROVALS: each reason form says what is missing, on a computer and on a phone with the keyboard op | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ATTENDANCE-APPROVALS: the Overview card, its drawer, the badge, an own request, a manager's team, and the pers | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ATTENDANCE-APPROVALS: the other HR forms use the same reason box, on a computer and at 390 px | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | an installer: uploaded by an Admin, downloaded by staff, never seen by a student; a cancelled computer | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | ATTENDANCE-TABLE: late, long break, no punch out, on leave, holiday; day, week, month, phone and dark | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | QR-TO-COMPUTER: a scan punches in signed in, signed out and after a two-step code, at 390 px; never twice, not | PASS (MOCKED) | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | QR-TO-COMPUTER: the board says starting, not started and no computer linked; the minutes to start are a settin | PASS | browser run ZS_attendance, attendance.spec.ts |
| SLIT | as the test signs in | MENU-ONE-ACTIVE: every admin menu link has one active link and one open group | PASS | browser run ZS_attendance, attendance.spec.ts |
| Harbour | as the test signs in | ONE-PUNCH: while attendance is off the old punch card works as before | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | an Admin switches attendance on, adds a division and a department | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | website: no location, outside, inside, breaks, and the same state on a phone | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | DESKTOP-LINK-FIX: an app that refuses or does not answer is shown with the reason and Try again; a browser sho | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | the desktop app's function: notice, link, recording, tray punches, screenshots, cancel | PASS (MOCKED) | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ONE-CONSENT: the app links and may record at once without asking, nobody is marked as accepted, and My profile | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ONE-PUNCH: an old punch still open is shown to the person and to HR, asked for and approved; outside waits for | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | the Admin screen: rows, filters, the day drawer, screenshots, and each view logged | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | a correction: asked by the person, decided by their manager; another manager is refused | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ATTENDANCE-APPROVALS: each reason form says what is missing, on a computer and on a phone with the keyboard op | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ATTENDANCE-APPROVALS: the Overview card, its drawer, the badge, an own request, a manager's team, and the pers | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ATTENDANCE-APPROVALS: the other HR forms use the same reason box, on a computer and at 390 px | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | an installer: uploaded by an Admin, downloaded by staff, never seen by a student; a cancelled computer | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | ATTENDANCE-TABLE: late, long break, no punch out, on leave, holiday; day, week, month, phone and dark | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | QR-TO-COMPUTER: a scan punches in signed in, signed out and after a two-step code, at 390 px; never twice, not | PASS (MOCKED) | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | QR-TO-COMPUTER: the board says starting, not started and no computer linked; the minutes to start are a settin | PASS | browser run ZH_r8, attendance.spec.ts |
| Harbour | as the test signs in | MENU-ONE-ACTIVE: every admin menu link has one active link and one open group | PASS | browser run ZH_r8, attendance.spec.ts |

## Browser: HR
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | the HR menu has one Attendance item (its hours tab and the pay schedule keep their old addresses), Leave, Publ | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | CALENDAR-HOVER: the mouse over a grey day never moves the month; the arrows, the lists, the keyboard and a cli | PASS | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | an active employee sees the new My HR sections and punches in and out with only the valid button offered | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | a leave request goes to the manager, who approves it from Leave approvals; the leave then shows on the employe | PASS | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | a confirmed public holiday appears in My HR and on the timesheet; a 'review' holiday is listed but not counted | PASS | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | the manager approves the fortnightly timesheet from Team timesheets; self-approval is not offered | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | HR locks the fortnightly period (leave accrues) and exports it to Xero; the CSV has Ordinary, Public Holiday a | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | a monthly period with an 8-hour shift is approved, locked and exported too | PASS | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | approve everybody who is ready in one click, put the others right, then lock and unlock | PASS | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | Payroll page (desktop): setup, a problem put right, approve and send in one click, own hours by another Admin, | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | Payroll page (phone): setup, a problem put right, approve and send in one click, own hours by another Admin, R | PASS (MOCKED) | browser run ZO_hrms_1_2, hrms.spec.ts |
| Outback | as the test signs in | Payroll form (desktop): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date,  | PASS (MOCKED) | browser run ZO_r3, hrms.spec.ts |
| Outback | as the test signs in | Payroll for somebody new (desktop): after Add as Active, what is missing, a tax file number that is never kept | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Payroll form (phone): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date, sw | PASS (MOCKED) | browser run ZO_r3, hrms.spec.ts |
| Outback | as the test signs in | Payroll for somebody new (phone): after Add as Active, what is missing, a tax file number that is never kept,  | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Payroll after activating somebody from onboarding: the form follows in the same drawer, and Later leaves them  | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Onboarding tax questions (desktop): three answers needed to submit, no tax file number, a foreign resident is  | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Onboarding tax questions (phone): three answers needed to submit, no tax file number, a foreign resident is no | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Onboarding page (desktop): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Logi (desktop) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZO_r3, hrms.spec.ts |
| Outback | as the test signs in | Onboarding page (phone): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Logi (phone) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | People clear (desktop): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | People clear (phone): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Casual and job types (desktop): the Leave tab of a casual, Job type needed in the list, on Details and on Payr | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Casual and job types (phone): the Leave tab of a casual, Job type needed in the list, on Details and on Payrol | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Unpaid for casual staff (desktop): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Unpaid for casual staff (phone): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZO_hrms_2_2, hrms.spec.ts |
| Outback | as the test signs in | Job form and last day (desktop): department and title added and used again, location filled in, a manager past | PASS | browser run ZO_r4, hrms.spec.ts |
| Outback | as the test signs in | Job form and last day (phone): department and title added and used again, location filled in, a manager past 2 | PASS | browser run ZO_r4, hrms.spec.ts |
| Outback | as the test signs in | Next never saves (desktop): three quick presses on a slowed-down page in the Payroll form, a job post and an o | PASS (MOCKED) | browser run ZO_r3, hrms.spec.ts |
| Outback | as the test signs in | Next never saves (phone): three quick presses on a slowed-down page in the Payroll form, a job post and an off | PASS (MOCKED) | browser run ZO_r3, hrms.spec.ts |
| SLIT | as the test signs in | the HR menu has one Attendance item (its hours tab and the pay schedule keep their old addresses), Leave, Publ | PASS (MOCKED) | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | CALENDAR-HOVER: the mouse over a grey day never moves the month; the arrows, the lists, the keyboard and a cli | PASS | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | an active employee sees the new My HR sections and punches in and out with only the valid button offered | PASS (MOCKED) | browser run ZS_r6, hrms.spec.ts |
| SLIT | as the test signs in | a leave request goes to the manager, who approves it from Leave approvals; the leave then shows on the employe | PASS | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | a confirmed public holiday appears in My HR and on the timesheet; a 'review' holiday is listed but not counted | PASS | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | the manager approves the fortnightly timesheet from Team timesheets; self-approval is not offered | PASS (MOCKED) | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | HR locks the fortnightly period (leave accrues) and exports it to Xero; the CSV has Ordinary, Public Holiday a | PASS (MOCKED) | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | a monthly period with an 8-hour shift is approved, locked and exported too | PASS | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | approve everybody who is ready in one click, put the others right, then lock and unlock | PASS | browser run ZS_hrms_1_2, hrms.spec.ts |
| SLIT | as the test signs in | Payroll page (desktop): setup, a problem put right, approve and send in one click, own hours by another Admin, | PASS (MOCKED) | browser run ZS_r6, hrms.spec.ts |
| SLIT | as the test signs in | Payroll page (phone): setup, a problem put right, approve and send in one click, own hours by another Admin, R | PASS (MOCKED) | browser run ZS_r6, hrms.spec.ts |
| SLIT | as the test signs in | Payroll form (desktop): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date,  | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Payroll for somebody new (desktop): after Add as Active, what is missing, a tax file number that is never kept | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Payroll form (phone): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date, sw | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Payroll for somebody new (phone): after Add as Active, what is missing, a tax file number that is never kept,  | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Payroll after activating somebody from onboarding: the form follows in the same drawer, and Later leaves them  | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Onboarding tax questions (desktop): three answers needed to submit, no tax file number, a foreign resident is  | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Onboarding tax questions (phone): three answers needed to submit, no tax file number, a foreign resident is no | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Onboarding page (desktop): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Logi (desktop) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Onboarding page (phone): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Logi (phone) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | People clear (desktop): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | People clear (phone): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Casual and job types (desktop): the Leave tab of a casual, Job type needed in the list, on Details and on Payr | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Casual and job types (phone): the Leave tab of a casual, Job type needed in the list, on Details and on Payrol | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Unpaid for casual staff (desktop): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Unpaid for casual staff (phone): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Job form and last day (desktop): department and title added and used again, location filled in, a manager past | PASS | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Job form and last day (phone): department and title added and used again, location filled in, a manager past 2 | PASS | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Next never saves (desktop): three quick presses on a slowed-down page in the Payroll form, a job post and an o | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| SLIT | as the test signs in | Next never saves (phone): three quick presses on a slowed-down page in the Payroll form, a job post and an off | PASS (MOCKED) | browser run ZS_hrms_2_2, hrms.spec.ts |
| Harbour | as the test signs in | the HR menu has one Attendance item (its hours tab and the pay schedule keep their old addresses), Leave, Publ | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | CALENDAR-HOVER: the mouse over a grey day never moves the month; the arrows, the lists, the keyboard and a cli | PASS | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | an active employee sees the new My HR sections and punches in and out with only the valid button offered | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | a leave request goes to the manager, who approves it from Leave approvals; the leave then shows on the employe | PASS | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | a confirmed public holiday appears in My HR and on the timesheet; a 'review' holiday is listed but not counted | PASS | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | the manager approves the fortnightly timesheet from Team timesheets; self-approval is not offered | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | HR locks the fortnightly period (leave accrues) and exports it to Xero; the CSV has Ordinary, Public Holiday a | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | a monthly period with an 8-hour shift is approved, locked and exported too | PASS | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | approve everybody who is ready in one click, put the others right, then lock and unlock | PASS | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Payroll page (desktop): setup, a problem put right, approve and send in one click, own hours by another Admin, | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Payroll page (phone): setup, a problem put right, approve and send in one click, own hours by another Admin, R | PASS (MOCKED) | browser run ZH_r4, hrms.spec.ts |
| Harbour | as the test signs in | Payroll form (desktop): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date,  | PASS (MOCKED) | browser run ZH_r9, hrms.spec.ts |
| Harbour | as the test signs in | Payroll for somebody new (desktop): after Add as Active, what is missing, a tax file number that is never kept | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Payroll form (phone): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date, sw | PASS (MOCKED) | browser run ZH_r9, hrms.spec.ts |
| Harbour | as the test signs in | Payroll for somebody new (phone): after Add as Active, what is missing, a tax file number that is never kept,  | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Payroll after activating somebody from onboarding: the form follows in the same drawer, and Later leaves them  | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Onboarding tax questions (desktop): three answers needed to submit, no tax file number, a foreign resident is  | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Onboarding tax questions (phone): three answers needed to submit, no tax file number, a foreign resident is no | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Onboarding page (desktop): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Logi (desktop) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Onboarding page (phone): one header, one main button, every action in the menu, cards, nothing cut off | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Logi (phone) never covers a button, field or word, wherever it was put, and is always there | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | People clear (desktop): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | People clear (phone): the list, Details, Pay with what is left, Leave with one way to correct a balance | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Casual and job types (desktop): the Leave tab of a casual, Job type needed in the list, on Details and on Payr | PASS (MOCKED) | browser run ZH_r4, hrms.spec.ts |
| Harbour | as the test signs in | Casual and job types (phone): the Leave tab of a casual, Job type needed in the list, on Details and on Payrol | PASS (MOCKED) | browser run ZH_r4, hrms.spec.ts |
| Harbour | as the test signs in | Unpaid for casual staff (desktop): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Unpaid for casual staff (phone): My HR, the approval, Add leave for one and for several, and Payroll setup | PASS (MOCKED) | browser run ZH_hrms, hrms.spec.ts |
| Harbour | as the test signs in | Job form and last day (desktop): department and title added and used again, location filled in, a manager past | PASS | browser run ZH_r9, hrms.spec.ts |
| Harbour | as the test signs in | Job form and last day (phone): department and title added and used again, location filled in, a manager past 2 | PASS | browser run ZH_r9, hrms.spec.ts |
| Harbour | as the test signs in | Next never saves (desktop): three quick presses on a slowed-down page in the Payroll form, a job post and an o | PASS (MOCKED) | browser run ZH_r9, hrms.spec.ts |
| Harbour | as the test signs in | Next never saves (phone): three quick presses on a slowed-down page in the Payroll form, a job post and an off | PASS (MOCKED) | browser run ZH_r9, hrms.spec.ts |

## Browser: Assessments
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | PDF-WORKBOOK Save draft enables Preview as learner and Publish without a reload | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK create from a unit file: the stored PDF becomes the draft's workbook, read and saved, not publish | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK upload-first Add assessment: CPCCPD2012 prefills CPC30620 and the unit, opens with the workbook a | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK CPCCPD2012 on its workbook: questions cropped from the PDF, tables as grids or cards, autosave, r | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK CPCCPD2012 marking on the workbook: the trainer marks, returns attempt 1; attempt 2 starts from t | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | ASM-THREE-ATTEMPTS CPCCPD2012 on a unit batch: trainer-role staff marks; three NYS end the attempts; S on atte | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | ASM-EXTENSION-DISPLAY an override past the unit's end date shows as an extension on the Assignments tab, the p | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK RIICWD525E on its workbook: 36 steps, 1.2 asks for its parts a-p, Appendix B optional, nothing of | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK autosave: a failed save, offline / online and an expired sign-in never show Saved, keep the answe | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK a trainer of another intake is refused the marking view | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK unit mapping: AI suggestions (lab stand-in) are ticks to confirm, keyed by the printed question n | PASS (MOCKED) | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK copy assessment: the copy has its own workbook file, the fields and the mapping | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK preview as learner: the admin walks the student wizard of the version; nothing is saved | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK progress bar: one bar with task ticks and labels for 1, 2, 3 and 5 tasks, desktop and phone | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | UI-SELECT: the searchable dropdown in the assessment area and on other pages (search, groups, dialog, keyboard | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | ASM-OPEN-RACE: two simultaneous starts give the student one open attempt, and neither start fails | PASS | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | PDF-WORKBOOK any layout: CPCCPD3035 by rules, AI fields to accept, click an empty area, Publish waits, the lay | PASS (MOCKED) | browser run ZO_assessments, assessments.spec.ts |
| Outback | as the test signs in | ASSESSMENT-PANEL the assessment drawer from Assessments, Units and the student drawer; Back closes it; Previou | PASS | browser run ZO_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK Save draft enables Preview as learner and Publish without a reload | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK create from a unit file: the stored PDF becomes the draft's workbook, read and saved, not publish | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK upload-first Add assessment: CPCCPD2012 prefills CPC30620 and the unit, opens with the workbook a | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK CPCCPD2012 on its workbook: questions cropped from the PDF, tables as grids or cards, autosave, r | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK CPCCPD2012 marking on the workbook: the trainer marks, returns attempt 1; attempt 2 starts from t | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | ASM-THREE-ATTEMPTS CPCCPD2012 on a unit batch: trainer-role staff marks; three NYS end the attempts; S on atte | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | ASM-EXTENSION-DISPLAY an override past the unit's end date shows as an extension on the Assignments tab, the p | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK RIICWD525E on its workbook: 36 steps, 1.2 asks for its parts a-p, Appendix B optional, nothing of | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK autosave: a failed save, offline / online and an expired sign-in never show Saved, keep the answe | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK a trainer of another intake is refused the marking view | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK unit mapping: AI suggestions (lab stand-in) are ticks to confirm, keyed by the printed question n | PASS (MOCKED) | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK copy assessment: the copy has its own workbook file, the fields and the mapping | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK preview as learner: the admin walks the student wizard of the version; nothing is saved | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK progress bar: one bar with task ticks and labels for 1, 2, 3 and 5 tasks, desktop and phone | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | UI-SELECT: the searchable dropdown in the assessment area and on other pages (search, groups, dialog, keyboard | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | ASM-OPEN-RACE: two simultaneous starts give the student one open attempt, and neither start fails | PASS | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | PDF-WORKBOOK any layout: CPCCPD3035 by rules, AI fields to accept, click an empty area, Publish waits, the lay | PASS (MOCKED) | browser run ZS_assessments, assessments.spec.ts |
| SLIT | as the test signs in | ASSESSMENT-PANEL the assessment drawer from Assessments, Units and the student drawer; Back closes it; Previou | PASS | browser run ZS_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK Save draft enables Preview as learner and Publish without a reload | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK create from a unit file: the stored PDF becomes the draft's workbook, read and saved, not publish | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK upload-first Add assessment: CPCCPD2012 prefills CPC30620 and the unit, opens with the workbook a | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK CPCCPD2012 on its workbook: questions cropped from the PDF, tables as grids or cards, autosave, r | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK CPCCPD2012 marking on the workbook: the trainer marks, returns attempt 1; attempt 2 starts from t | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | ASM-THREE-ATTEMPTS CPCCPD2012 on a unit batch: trainer-role staff marks; three NYS end the attempts; S on atte | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | ASM-EXTENSION-DISPLAY an override past the unit's end date shows as an extension on the Assignments tab, the p | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK RIICWD525E on its workbook: 36 steps, 1.2 asks for its parts a-p, Appendix B optional, nothing of | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK autosave: a failed save, offline / online and an expired sign-in never show Saved, keep the answe | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK a trainer of another intake is refused the marking view | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK unit mapping: AI suggestions (lab stand-in) are ticks to confirm, keyed by the printed question n | PASS (MOCKED) | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK copy assessment: the copy has its own workbook file, the fields and the mapping | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK preview as learner: the admin walks the student wizard of the version; nothing is saved | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK progress bar: one bar with task ticks and labels for 1, 2, 3 and 5 tasks, desktop and phone | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | UI-SELECT: the searchable dropdown in the assessment area and on other pages (search, groups, dialog, keyboard | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | ASM-OPEN-RACE: two simultaneous starts give the student one open attempt, and neither start fails | PASS | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | PDF-WORKBOOK any layout: CPCCPD3035 by rules, AI fields to accept, click an empty area, Publish waits, the lay | PASS (MOCKED) | browser run ZH_assessments, assessments.spec.ts |
| Harbour | as the test signs in | ASSESSMENT-PANEL the assessment drawer from Assessments, Units and the student drawer; Back closes it; Previou | PASS | browser run ZH_assessments, assessments.spec.ts |

## Browser: Applications, students, website, studio
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| Outback | as the test signs in | student registration still works and opens the application wizard | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | Enroll now is for students only: it opens on the student's details and says how agencies and staff join | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | an agency cannot register itself: it is told to ask for an invitation, and nothing is stored | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | the admin staff invitation still works: invite, mail, sign in | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | bulk documents: all files at once, each scanned and attached to its document (no type to choose), only the mis | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | a student opening an application sent to them with documents missing gets the one page of cards | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | the student document wizard: upload, reading, emergency contact and the phone rules look and behave as before | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Outback | as the test signs in | the enrolment wizard's intake follows the course: only open intakes from the database, cleared on a course cha | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | WIZARD-NEXT-ONCE: pick intake → single Next click → lands on the next step | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | DRAFT-RESUME: documents, personal details and address done -> close -> reopen lands on Language with everythin | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | SCAN-PROGRESS: five documents show live scanning progress (n of 5 done); the one that could not be read is lis | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | identity email: Admin > Users flags another CMS user's email live, a free one is available | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | student picker: an admin searches, selects an existing student (mobile prefilled) and starts the application f | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | dropdowns in the application wizard opened in a record drawer: picked by mouse (click, scroll, search) and by  | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | student picker: an agent adds a new student from the popup (search text prefilled) and the new student is sele | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | student picker: a duplicate email in the popup says it is in use and offers the existing student | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | student picker: an agent cannot find another agency's student (only their own agency's) | PASS | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | agency assistant: an agent finds their student, sees what needs action and raises a ticket from the chat (own  | PASS (MOCKED) | browser run ZO_regression_1_5, regression.spec.ts |
| Outback | as the test signs in | logi new application: the agent uploads every document first, Logi reads them, asks only what is missing and s | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | switch view bar: dragged up by its handle, kept on screen and where it was left (VIEW-AS-MOVABLE) | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | assistant everywhere: a student asks for leave and sends a question from the chat; an Admin approves the leave | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | identity email: portal Add user flags another agency's agent and a student login live (one portal role per log | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | identity email: public student sign-up with an email that already has an account says so, with Sign in and For | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | status workflow: the list opens an application from its name; Take action lists only the backend's moves; the  | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | status flow: Submitted → Issue offer letter → accepted → Issue CoE / VoE → Enrolled (one step); Withdraw needs | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | Students › Induction: capsule for Awaiting induction (listed first), drawer with auto name and 12-hour times,  | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | Message from the student drawer: Messages stacks on top, fits, closes back to the same student and tab | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | status per person: agent and student see the current status and only their own actions; no staff menu | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | AGENCY-RESUBMIT + STATUS-DROPDOWN-DRAWERS: the consultant sends an Action required to the student; every statu | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | AWAITING-STUDENT-SIGNATURE-STATUS / STUDENT-TO-SIGN-PILL: a draft sent to the student reads Student to sign ev | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | KEEP-TYPED: a fee and the testing list typed but not saved stay when something changes elsewhere; a field nobo | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | GUARDIAN-SIGNS: a parent opens the link of a student under 18, confirms the code, reads and signs; only then t | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | SIGN-BUTTON-AWAITING: the student signs an application sent to them (Draft – Awaiting Student Signature); sign | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | Settings › Application statuses: an admin renames a status (live everywhere, audited), the automatic moves are | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | status workflow: an offer letter is uploaded and sent to the agent who started the application; the agent acce | PASS (MOCKED) | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | status workflow: a template letter goes to the student when staff created the application or the student appli | PASS | browser run ZO_regression_2_5, regression.spec.ts |
| Outback | as the test signs in | letter questions: a new offer letter's unknown value is asked before Send, a student letter's before it is mad | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer letter: the real SLIT letter on an application like SLIT-2026-0080 (course by slug, no fees or intake, a | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer letter: a packaged application (2 courses): a course row and a fee block per course, the combined total, | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer letter: no active student template: the drawer offers Create template and Upload letter instead | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer letter templates: a logo inserted and pictures pasted go to template-assets, a pasted Word table keeps i | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer letter: values from the application, course, intake and fees, read-only; a missing student detail is fix | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer signing: the SLIT letter is emailed to the student with a personal link; viewed and signed without loggi | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | OFFER-FEES-FIXED: the offer letter shows the course fees as set on the course, even when the agency has a scho | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | application dates: the Dates section corrects the offer dates; the letter and the signed copy are made again w | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | initial payment: accepted offer -> no email; the link asks for the full amount (no choice); an Admin splits $1 | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | offer signing: a resend replaces the link (the old one shows the friendly page, Request a new link tells admis | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | unit uploads: ZIP + files through the uploader, unsafe ZIPs and fakes refused, checked Results evidence, no di | PASS | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | upload review: suggested folders, units per course, Show to students, live at once, visibility labels, one-cli | PASS | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | Inductions › Students: earliest first with overdue, Remind (one hub email, logged, 24-hour warning), Remind se | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | Overview approvals: row / Open open the approval itself, approve -> toast, Back to Overview, count and badge m | PASS | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | INDUCTION-SETUP-COMPLETE / ADD-STUDENT-ENROLMENT-FORM: signed – setup pending, confirm plan + allocate trainin | PASS | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | student record: four folders, old links, Back, keyboard and phone width | PASS | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | MC-2: Change agency drawer, agency Courses page, agency A's application and payments, student portal | PASS (MOCKED) | browser run ZO_regression_3_5, regression.spec.ts |
| Outback | as the test signs in | MC-3: later course material fee on the Fees tab (waiting for the signed offer, not set) | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-4: Start next course (checklist, material fee reason) | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-5: Record CoE number on a later Tentative course | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-6: Add another course, agency files on its own course, cancel a course added by mistake | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-7: the enrolment form: one course as before; Add another course to this application (study order, own intak | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-7: the package offer letter (3 courses): one letter and one signature, 29,500 in total, 1,000 now; later ma | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-7: a one-course offer letter is unchanged (before / after copies) | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | COURSE-END-DATE: a two-course offer letter shows each course's start, end and weeks | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | MC-7: a one-course letter is signed from the link as today (desktop and phone), then the CoE makes one Qualifi | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | LOGI-DESIGN: on the Replace wizard's design step Logi is the design chat (three designs per message, one chang | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | LOGI-DESIGN-PLACES: an Admin can switch Logi design off for a place; the sign and Logi's designer then stay aw | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | LOGI-DESIGN-MORE: Logi designs a certificate's look and adds a checked letterhead; nothing is kept until the a | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-RELATIONS: defaults (one per kind, published only), and the letterhead moves to the header in use and t | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-WORKFLOWS: the live enrolment letter is brought into Studio, approved, connected, and written back to t | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Outback | as the test signs in | STUDIO-FORMS: the enrolment form is managed in Studio: a question is added in a draft, previewed online and in | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Outback | as the test signs in | STUDIO-FORMS-REST: the agent forms and the staff registration form are managed in Studio by their questions, a | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Outback | as the test signs in | UNIVERSAL-FORMS: a new form is made in Studio step by step, with a question that depends on another, it is pub | PASS | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | UNIVERSAL-FORMS-MORE: a fill-in form takes a file and a signature, an answer is changed, people are reminded,  | PASS (MOCKED) | browser run ZO_regression_4_5, regression.spec.ts |
| Outback | as the test signs in | FORM-REQUESTS: a Studio form sends a leave request into the existing workflow, with a draft, a reference, its  | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | POLICY-LINK: a Compliance policy is linked to its Document Studio policy, shows that version, and Studio shows | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | FORM-POLICIES-READ: a person reads the policy a form links, ticks it, and the answer keeps the version read | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | FORM-WORDING-SHOWN: a person sees the form's wording, signs under its declaration last, and the Admin opens th | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | COMPLIANCE-VALUES: an Admin changes a compliance value on Compliance › Rules, a looser one is refused, and the | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | POLICY-READY: Create policy makes the draft at once from its prepared wording, without the AI | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | WIZARD-FRAMEWORK: the document wizard keeps its answers, shows the inherited look, and ends with a draft | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-SIMPLE-FLOW: Edit then Save and publish puts a change in use in one step and updates what includes it;  | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-RELIES-ON: a policy relies on another policy; a circle is refused; when the other changes it needs revi | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | CHANGE-LOG: one entry per change with what was updated with it and what stayed behind; the tree shows what an  | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | TEMPLATE-WIZARDS: a variable is added step by step, and a section is made to follow a Business rule | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | NEW-VERSION-FIRST: New makes a separate footer; a change to an existing one is its next version, and approving | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | WIZARD-FLOWS: the change default, update and restore wizards review first, then approve everything together | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-REMAINING: a Word file is imported with its details mapped, variables show as chips while editing, a tr | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-COMPLIANCE: a requirement from the register blocks a document until the source is verified and a review | PASS | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-DRAFT: Create with Logi makes a working draft from approved content; unknown variables and invented par | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | STUDIO-DESIGN: the AI Design Assistant designs a header, refines it, keeps every option in the library and fil | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| Outback | as the test signs in | INTEGRATION-OWN-KEYS: Xero app keys save, a declined sign-in keeps them with a Sign in button, and Remove asks | PASS (MOCKED) | browser run ZO_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | student registration still works and opens the application wizard | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | Enroll now is for students only: it opens on the student's details and says how agencies and staff join | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | an agency cannot register itself: it is told to ask for an invitation, and nothing is stored | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | the admin staff invitation still works: invite, mail, sign in | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | bulk documents: all files at once, each scanned and attached to its document (no type to choose), only the mis | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | a student opening an application sent to them with documents missing gets the one page of cards | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | the student document wizard: upload, reading, emergency contact and the phone rules look and behave as before | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| SLIT | as the test signs in | the enrolment wizard's intake follows the course: only open intakes from the database, cleared on a course cha | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | WIZARD-NEXT-ONCE: pick intake → single Next click → lands on the next step | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | DRAFT-RESUME: documents, personal details and address done -> close -> reopen lands on Language with everythin | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | SCAN-PROGRESS: five documents show live scanning progress (n of 5 done); the one that could not be read is lis | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | identity email: Admin > Users flags another CMS user's email live, a free one is available | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | student picker: an admin searches, selects an existing student (mobile prefilled) and starts the application f | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | dropdowns in the application wizard opened in a record drawer: picked by mouse (click, scroll, search) and by  | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | student picker: an agent adds a new student from the popup (search text prefilled) and the new student is sele | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | student picker: a duplicate email in the popup says it is in use and offers the existing student | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | student picker: an agent cannot find another agency's student (only their own agency's) | PASS | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | agency assistant: an agent finds their student, sees what needs action and raises a ticket from the chat (own  | PASS (MOCKED) | browser run ZS_regression_1_5, regression.spec.ts |
| SLIT | as the test signs in | logi new application: the agent uploads every document first, Logi reads them, asks only what is missing and s | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | switch view bar: dragged up by its handle, kept on screen and where it was left (VIEW-AS-MOVABLE) | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | assistant everywhere: a student asks for leave and sends a question from the chat; an Admin approves the leave | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | identity email: portal Add user flags another agency's agent and a student login live (one portal role per log | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | identity email: public student sign-up with an email that already has an account says so, with Sign in and For | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | status workflow: the list opens an application from its name; Take action lists only the backend's moves; the  | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | status flow: Submitted → Issue offer letter → accepted → Issue CoE / VoE → Enrolled (one step); Withdraw needs | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | Students › Induction: capsule for Awaiting induction (listed first), drawer with auto name and 12-hour times,  | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | Message from the student drawer: Messages stacks on top, fits, closes back to the same student and tab | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | status per person: agent and student see the current status and only their own actions; no staff menu | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | AGENCY-RESUBMIT + STATUS-DROPDOWN-DRAWERS: the consultant sends an Action required to the student; every statu | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | AWAITING-STUDENT-SIGNATURE-STATUS / STUDENT-TO-SIGN-PILL: a draft sent to the student reads Student to sign ev | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | KEEP-TYPED: a fee and the testing list typed but not saved stay when something changes elsewhere; a field nobo | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | GUARDIAN-SIGNS: a parent opens the link of a student under 18, confirms the code, reads and signs; only then t | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | SIGN-BUTTON-AWAITING: the student signs an application sent to them (Draft – Awaiting Student Signature); sign | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | Settings › Application statuses: an admin renames a status (live everywhere, audited), the automatic moves are | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | status workflow: an offer letter is uploaded and sent to the agent who started the application; the agent acce | PASS (MOCKED) | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | status workflow: a template letter goes to the student when staff created the application or the student appli | PASS | browser run ZS_regression_2_5, regression.spec.ts |
| SLIT | as the test signs in | letter questions: a new offer letter's unknown value is asked before Send, a student letter's before it is mad | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer letter: the real SLIT letter on an application like SLIT-2026-0080 (course by slug, no fees or intake, a | PASS (MOCKED) | browser run ZS_r7, regression.spec.ts |
| SLIT | as the test signs in | offer letter: a packaged application (2 courses): a course row and a fee block per course, the combined total, | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer letter: no active student template: the drawer offers Create template and Upload letter instead | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer letter templates: a logo inserted and pictures pasted go to template-assets, a pasted Word table keeps i | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer letter: values from the application, course, intake and fees, read-only; a missing student detail is fix | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer signing: the SLIT letter is emailed to the student with a personal link; viewed and signed without loggi | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | OFFER-FEES-FIXED: the offer letter shows the course fees as set on the course, even when the agency has a scho | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | application dates: the Dates section corrects the offer dates; the letter and the signed copy are made again w | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | initial payment: accepted offer -> no email; the link asks for the full amount (no choice); an Admin splits $1 | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | offer signing: a resend replaces the link (the old one shows the friendly page, Request a new link tells admis | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | unit uploads: ZIP + files through the uploader, unsafe ZIPs and fakes refused, checked Results evidence, no di | PASS | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | upload review: suggested folders, units per course, Show to students, live at once, visibility labels, one-cli | PASS | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | Inductions › Students: earliest first with overdue, Remind (one hub email, logged, 24-hour warning), Remind se | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | Overview approvals: row / Open open the approval itself, approve -> toast, Back to Overview, count and badge m | PASS | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | INDUCTION-SETUP-COMPLETE / ADD-STUDENT-ENROLMENT-FORM: signed – setup pending, confirm plan + allocate trainin | PASS | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | student record: four folders, old links, Back, keyboard and phone width | PASS | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | MC-2: Change agency drawer, agency Courses page, agency A's application and payments, student portal | PASS (MOCKED) | browser run ZS_regression_3_5, regression.spec.ts |
| SLIT | as the test signs in | MC-3: later course material fee on the Fees tab (waiting for the signed offer, not set) | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-4: Start next course (checklist, material fee reason) | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-5: Record CoE number on a later Tentative course | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-6: Add another course, agency files on its own course, cancel a course added by mistake | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-7: the enrolment form: one course as before; Add another course to this application (study order, own intak | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-7: the package offer letter (3 courses): one letter and one signature, 29,500 in total, 1,000 now; later ma | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-7: a one-course offer letter is unchanged (before / after copies) | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | COURSE-END-DATE: a two-course offer letter shows each course's start, end and weeks | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | MC-7: a one-course letter is signed from the link as today (desktop and phone), then the CoE makes one Qualifi | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | LOGI-DESIGN: on the Replace wizard's design step Logi is the design chat (three designs per message, one chang | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | LOGI-DESIGN-PLACES: an Admin can switch Logi design off for a place; the sign and Logi's designer then stay aw | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | LOGI-DESIGN-MORE: Logi designs a certificate's look and adds a checked letterhead; nothing is kept until the a | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-RELATIONS: defaults (one per kind, published only), and the letterhead moves to the header in use and t | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-WORKFLOWS: the live enrolment letter is brought into Studio, approved, connected, and written back to t | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| SLIT | as the test signs in | STUDIO-FORMS: the enrolment form is managed in Studio: a question is added in a draft, previewed online and in | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| SLIT | as the test signs in | STUDIO-FORMS-REST: the agent forms and the staff registration form are managed in Studio by their questions, a | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| SLIT | as the test signs in | UNIVERSAL-FORMS: a new form is made in Studio step by step, with a question that depends on another, it is pub | PASS | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | UNIVERSAL-FORMS-MORE: a fill-in form takes a file and a signature, an answer is changed, people are reminded,  | PASS (MOCKED) | browser run ZS_regression_4_5, regression.spec.ts |
| SLIT | as the test signs in | FORM-REQUESTS: a Studio form sends a leave request into the existing workflow, with a draft, a reference, its  | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | POLICY-LINK: a Compliance policy is linked to its Document Studio policy, shows that version, and Studio shows | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | FORM-POLICIES-READ: a person reads the policy a form links, ticks it, and the answer keeps the version read | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | FORM-WORDING-SHOWN: a person sees the form's wording, signs under its declaration last, and the Admin opens th | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | COMPLIANCE-VALUES: an Admin changes a compliance value on Compliance › Rules, a looser one is refused, and the | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | POLICY-READY: Create policy makes the draft at once from its prepared wording, without the AI | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | WIZARD-FRAMEWORK: the document wizard keeps its answers, shows the inherited look, and ends with a draft | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-SIMPLE-FLOW: Edit then Save and publish puts a change in use in one step and updates what includes it;  | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-RELIES-ON: a policy relies on another policy; a circle is refused; when the other changes it needs revi | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | CHANGE-LOG: one entry per change with what was updated with it and what stayed behind; the tree shows what an  | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | TEMPLATE-WIZARDS: a variable is added step by step, and a section is made to follow a Business rule | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | NEW-VERSION-FIRST: New makes a separate footer; a change to an existing one is its next version, and approving | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | WIZARD-FLOWS: the change default, update and restore wizards review first, then approve everything together | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-REMAINING: a Word file is imported with its details mapped, variables show as chips while editing, a tr | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-COMPLIANCE: a requirement from the register blocks a document until the source is verified and a review | PASS | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-DRAFT: Create with Logi makes a working draft from approved content; unknown variables and invented par | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | STUDIO-DESIGN: the AI Design Assistant designs a header, refines it, keeps every option in the library and fil | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| SLIT | as the test signs in | INTEGRATION-OWN-KEYS: Xero app keys save, a declined sign-in keeps them with a Sign in button, and Remove asks | PASS (MOCKED) | browser run ZS_regression_5_5, regression.spec.ts |
| Harbour | as the test signs in | student registration still works and opens the application wizard | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | Enroll now is for students only: it opens on the student's details and says how agencies and staff join | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | an agency cannot register itself: it is told to ask for an invitation, and nothing is stored | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | the admin staff invitation still works: invite, mail, sign in | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | bulk documents: all files at once, each scanned and attached to its document (no type to choose), only the mis | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | a student opening an application sent to them with documents missing gets the one page of cards | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | the student document wizard: upload, reading, emergency contact and the phone rules look and behave as before | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Harbour | as the test signs in | the enrolment wizard's intake follows the course: only open intakes from the database, cleared on a course cha | PASS | browser run ZH_r5, regression.spec.ts |
| Harbour | as the test signs in | WIZARD-NEXT-ONCE: pick intake → single Next click → lands on the next step | PASS | browser run ZH_r5, regression.spec.ts |
| Harbour | as the test signs in | DRAFT-RESUME: documents, personal details and address done -> close -> reopen lands on Language with everythin | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | SCAN-PROGRESS: five documents show live scanning progress (n of 5 done); the one that could not be read is lis | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | identity email: Admin > Users flags another CMS user's email live, a free one is available | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | student picker: an admin searches, selects an existing student (mobile prefilled) and starts the application f | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | dropdowns in the application wizard opened in a record drawer: picked by mouse (click, scroll, search) and by  | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | student picker: an agent adds a new student from the popup (search text prefilled) and the new student is sele | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | student picker: a duplicate email in the popup says it is in use and offers the existing student | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | student picker: an agent cannot find another agency's student (only their own agency's) | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | agency assistant: an agent finds their student, sees what needs action and raises a ticket from the chat (own  | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | logi new application: the agent uploads every document first, Logi reads them, asks only what is missing and s | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | switch view bar: dragged up by its handle, kept on screen and where it was left (VIEW-AS-MOVABLE) | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | assistant everywhere: a student asks for leave and sends a question from the chat; an Admin approves the leave | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | identity email: portal Add user flags another agency's agent and a student login live (one portal role per log | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | identity email: public student sign-up with an email that already has an account says so, with Sign in and For | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | status workflow: the list opens an application from its name; Take action lists only the backend's moves; the  | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | status flow: Submitted → Issue offer letter → accepted → Issue CoE / VoE → Enrolled (one step); Withdraw needs | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | Students › Induction: capsule for Awaiting induction (listed first), drawer with auto name and 12-hour times,  | PASS | browser run ZH_r5, regression.spec.ts |
| Harbour | as the test signs in | Message from the student drawer: Messages stacks on top, fits, closes back to the same student and tab | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | status per person: agent and student see the current status and only their own actions; no staff menu | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | AGENCY-RESUBMIT + STATUS-DROPDOWN-DRAWERS: the consultant sends an Action required to the student; every statu | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | AWAITING-STUDENT-SIGNATURE-STATUS / STUDENT-TO-SIGN-PILL: a draft sent to the student reads Student to sign ev | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | KEEP-TYPED: a fee and the testing list typed but not saved stay when something changes elsewhere; a field nobo | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | GUARDIAN-SIGNS: a parent opens the link of a student under 18, confirms the code, reads and signs; only then t | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | SIGN-BUTTON-AWAITING: the student signs an application sent to them (Draft – Awaiting Student Signature); sign | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | Settings › Application statuses: an admin renames a status (live everywhere, audited), the automatic moves are | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | status workflow: an offer letter is uploaded and sent to the agent who started the application; the agent acce | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | status workflow: a template letter goes to the student when staff created the application or the student appli | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | letter questions: a new offer letter's unknown value is asked before Send, a student letter's before it is mad | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer letter: the real SLIT letter on an application like SLIT-2026-0080 (course by slug, no fees or intake, a | PASS (MOCKED) | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | offer letter: a packaged application (2 courses): a course row and a fee block per course, the combined total, | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer letter: no active student template: the drawer offers Create template and Upload letter instead | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer letter templates: a logo inserted and pictures pasted go to template-assets, a pasted Word table keeps i | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer letter: values from the application, course, intake and fees, read-only; a missing student detail is fix | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer signing: the SLIT letter is emailed to the student with a personal link; viewed and signed without loggi | PASS (MOCKED) | browser run ZH_r10, regression.spec.ts |
| Harbour | as the test signs in | OFFER-FEES-FIXED: the offer letter shows the course fees as set on the course, even when the agency has a scho | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | application dates: the Dates section corrects the offer dates; the letter and the signed copy are made again w | PASS (MOCKED) | browser run ZH_r10, regression.spec.ts |
| Harbour | as the test signs in | initial payment: accepted offer -> no email; the link asks for the full amount (no choice); an Admin splits $1 | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | offer signing: a resend replaces the link (the old one shows the friendly page, Request a new link tells admis | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | unit uploads: ZIP + files through the uploader, unsafe ZIPs and fakes refused, checked Results evidence, no di | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | upload review: suggested folders, units per course, Show to students, live at once, visibility labels, one-cli | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | Inductions › Students: earliest first with overdue, Remind (one hub email, logged, 24-hour warning), Remind se | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | Overview approvals: row / Open open the approval itself, approve -> toast, Back to Overview, count and badge m | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | INDUCTION-SETUP-COMPLETE / ADD-STUDENT-ENROLMENT-FORM: signed – setup pending, confirm plan + allocate trainin | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | student record: four folders, old links, Back, keyboard and phone width | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-2: Change agency drawer, agency Courses page, agency A's application and payments, student portal | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-3: later course material fee on the Fees tab (waiting for the signed offer, not set) | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-4: Start next course (checklist, material fee reason) | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-5: Record CoE number on a later Tentative course | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-6: Add another course, agency files on its own course, cancel a course added by mistake | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-7: the enrolment form: one course as before; Add another course to this application (study order, own intak | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-7: the package offer letter (3 courses): one letter and one signature, 29,500 in total, 1,000 now; later ma | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-7: a one-course offer letter is unchanged (before / after copies) | PASS (MOCKED) | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | COURSE-END-DATE: a two-course offer letter shows each course's start, end and weeks | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | MC-7: a one-course letter is signed from the link as today (desktop and phone), then the CoE makes one Qualifi | PASS | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | LOGI-DESIGN: on the Replace wizard's design step Logi is the design chat (three designs per message, one chang | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | LOGI-DESIGN-PLACES: an Admin can switch Logi design off for a place; the sign and Logi's designer then stay aw | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | LOGI-DESIGN-MORE: Logi designs a certificate's look and adds a checked letterhead; nothing is kept until the a | PASS (MOCKED) | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-RELATIONS: defaults (one per kind, published only), and the letterhead moves to the header in use and t | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-WORKFLOWS: the live enrolment letter is brought into Studio, approved, connected, and written back to t | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Harbour | as the test signs in | STUDIO-FORMS: the enrolment form is managed in Studio: a question is added in a draft, previewed online and in | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Harbour | as the test signs in | STUDIO-FORMS-REST: the agent forms and the staff registration form are managed in Studio by their questions, a | NOT RUN | the screen this test starts from was taken away by a later owner decision; the rules behind it pass in the database suites; main cannot run it either |
| Harbour | as the test signs in | UNIVERSAL-FORMS: a new form is made in Studio step by step, with a question that depends on another, it is pub | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | UNIVERSAL-FORMS-MORE: a fill-in form takes a file and a signature, an answer is changed, people are reminded,  | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | FORM-REQUESTS: a Studio form sends a leave request into the existing workflow, with a draft, a reference, its  | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | POLICY-LINK: a Compliance policy is linked to its Document Studio policy, shows that version, and Studio shows | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | FORM-POLICIES-READ: a person reads the policy a form links, ticks it, and the answer keeps the version read | PASS | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | FORM-WORDING-SHOWN: a person sees the form's wording, signs under its declaration last, and the Admin opens th | PASS | browser run ZH_r6, regression.spec.ts |
| Harbour | as the test signs in | COMPLIANCE-VALUES: an Admin changes a compliance value on Compliance › Rules, a looser one is refused, and the | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | POLICY-READY: Create policy makes the draft at once from its prepared wording, without the AI | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | WIZARD-FRAMEWORK: the document wizard keeps its answers, shows the inherited look, and ends with a draft | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-SIMPLE-FLOW: Edit then Save and publish puts a change in use in one step and updates what includes it;  | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-RELIES-ON: a policy relies on another policy; a circle is refused; when the other changes it needs revi | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | CHANGE-LOG: one entry per change with what was updated with it and what stayed behind; the tree shows what an  | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | TEMPLATE-WIZARDS: a variable is added step by step, and a section is made to follow a Business rule | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | NEW-VERSION-FIRST: New makes a separate footer; a change to an existing one is its next version, and approving | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | WIZARD-FLOWS: the change default, update and restore wizards review first, then approve everything together | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-REMAINING: a Word file is imported with its details mapped, variables show as chips while editing, a tr | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-COMPLIANCE: a requirement from the register blocks a document until the source is verified and a review | PASS | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-DRAFT: Create with Logi makes a working draft from approved content; unknown variables and invented par | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | STUDIO-DESIGN: the AI Design Assistant designs a header, refines it, keeps every option in the library and fil | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |
| Harbour | as the test signs in | INTEGRATION-OWN-KEYS: Xero app keys save, a declined sign-in keeps them with a Sign in button, and Remove asks | PASS (MOCKED) | browser run ZH_regression, regression.spec.ts |

## Changed expected answers

Tests whose expected answer was changed, with the owner's decision that asked for it.

| Test | Old answer | New answer | Reason |
|---|---|---|---|
| regression: find my documents (2 tests) | A button looks for the documents in one file | Removed: the button is gone | BULK-UPLOAD-SIMPLE, 6 Dec 2026 |
| regression: bulk documents | Residency question asked; health cover not needed | No residency question; health cover attached; the privacy notice read first | TEMP-VISA-NOT-PR 21 Dec; WIZARD-OPTIONAL-DOCS 19 Dec |
| regression: identity email | A student's email is "available" until Send | Refused while typing; Send stays off | EMAIL-ONE-ROLE, 25 Nov |
| regression: status workflow, uploaded offer letter | A separate review bar with the status | The page header says "Next: ..." and holds Take action | The bar was taken off the page on main (HISTORY, 22 Dec) |
| regression: packaged offer letter | The second course ends 02/02/2029 | 05/02/2029: start plus 52 weeks, next Monday | COURSE-END-DATE, 24 Dec |
| regression: Student to sign | Study reason stored as the code 12 | Stored in the form's own words | A bare code is not one of the form's choices; only the test wrote it |
| regression: move to CoE | CoE at once | "Go on anyway" is ticked first when a check is open | COMPLIANCE-RULES, 23 Dec |
| regression: UNIVERSAL-FORMS | Questions read from a file; answers on a tab | Questions added by hand, step by step; answers open from the Forms table | FORM-STEPS and STUDIO-SIMPLE, 29 Dec |
| regression: UNIVERSAL-FORMS-MORE, FORM-REQUESTS | Publish on a Publish & Use tab | Publish and pick the workspaces on the Publish step | FORM-STEPS, FORM-DESTINATIONS, 29 Dec |
| regression: TEMPLATE-WIZARDS, STUDIO-DRAFT | A note for the first version | No note: the first version says so itself | POLICY-STEPS, 29 Dec |
| regression: STUDIO-RELIES-ON | Relies on is part of the wording screen | Relies on is its own step | POLICY-STEPS, 29 Dec |
| regression: CHANGE-LOG | Versions 2.0.0.0 and 1.1.0.0 | The next numbers, read from the database | Numbers count on from what the lab holds |
| regression: COMPLIANCE-VALUES | One named check needs work | At least one check is listed | Which one needs work depends on the details filled in |
| qualification: folder, deferral, CoE | Documents and Tasks tabs; three folders | No such tabs; four folders; Defer under More actions | QUALIFICATION-TABS 1 Dec; AGENT-TABS 19 Dec |
| assessments: own courses | No tuition fee | A tuition fee | The Qualification needs one before it is made |
| phase2_authorization_red 28, 29 | A shorter default menu for a new RTO | The full menu | Owner's answer in this request |
| phase2_authorization_red 358 | The old refusal wording | The new refusal wording | Owner's answer in this request |
| phase2_authorization_red 502 | No tenancy helper answers a visitor | rto_by_address and rto_profile do, with public details only | Owner's answer in this request |
| regression: a student sent an application | Opens on the documents step | Opens on the one page of cards, never the document wizard | STUDENT-SIGN-CARDS (HISTORY) |
| regression: offer letter goes to | Agent | Consultant | People working for an agency are called consultants on main |
| regression: STUDIO-WORKFLOWS, STUDIO-FORMS, STUDIO-FORMS-REST | Run | Not run (fixme): the page they start from was removed | WORKFLOW-PAGE-GONE, 29 Dec |
| assessments: signing | The pad is there at once | Type or Draw, Type first: the test chooses Draw | Signature box on main |
| assessments: what is missing before submitting | Sign the student declaration (page 7). | Sign once below: your signature covers every declaration listed. | SIGN-ONCE wording on main |
| assessments: dropdown check on another page | LMS completion page | Master calendars | Certificates replaced the completion page |
| qualification: deferral | A student with no batch can choose a return date | The test places the student in a batch first | DEFERRAL-RETURN-AT-UNIT-START, students are placed by an Admin |
| qualification: signed card for a consultant | Whole declaration wording on the Documents tab | The short card; whole wording is in the signed PDF | AGENT-TABS, 19 Dec |
| regression: student opens an application sent to them | Next: sign / Finish N parts | Also: Everything is correct, continue, when an earlier application's answers were brought over | Review of earlier answers on main |
| assessments: linked files | Any file is accepted | The file carries its unit code | The unit code guard on main |
| regression: bulk documents | Personal details follows with the mobile | Mobile and country of birth are asked with the documents; the page of personal details is passed over | BULK-CONTACT, 18 Dec |
| qualification: deferral | A Tentative student holds a batch place | The student has started (In Progress) before being placed and deferred | PLACES-ACTIVE-DEFERRED, 18 Dec |
| assessments: dropdown on Master calendars | The Course list always opens | Without a course that finished its setup it is closed and says so | Only what can be done is clickable, 10 Dec |
| acm, assessment_management, student_payments: three helper functions | Called directly by a signed-in Admin | Asked as their owner; same answers | Internal helpers are not called directly any more |
| assessments: workbook tests | The unit ends 31 December 2026 | The unit ends 90 days from today | The fixed day had come; late work is refused |
| qualification: link to one Qualification | /admin/qualifications/<id> opens its own page | It opens the student's record at that Qualification | STUDENT-FOUR-FOLDERS |
| multi-tenant: first administrator | "Set your password", then signs in again | "Set a new password", then straight in | The CMS password page |
| test-public-assistant-local-acceptance | one 190-letter line in the made-up PDF; fixed lab name; no organisation | lines of 70 letters; lab and organisation can be named | the PDF reader leaves out text beyond the page edge; the platform refuses a call without an organisation |
| acm 580 (next January in the calendar) | looked 366 days ahead | looks 400 days ahead | in January the next 31 January is more than 366 days away; the calendar itself is right |
| avetmiss_audit 24, 25 and acm workforce years | year of the server (UTC) | year in Melbourne | on New Years Day the two differ for 11 hours; the rule itself uses Melbourne |
| Harbour and Outback browser tests: names in letters, forms and screens | SLIT's own words | the organisation's own words (its name, prefix, RTO and CRICOS numbers) | each organisation must see its own; for SLIT nothing changes |
| Student application tests: privacy notice | waits under the application window | is read first, then the application | the notice could not be pressed under the window |
| MULTI-TENANT payments return address | a test address on this computer was refused for a second organisation | accepted when that address is the organisation's own registered one | only the lab uses it; other addresses stay refused |
| MC-7 enrolment form: email | empty, asked for | filled in from the student's account | known answers are not typed again |
| PDF-WORKBOOK unit mapping | the unit kept the code of the workbook used just before | the unit has this workbook's own code | a new draft is refused when the workbook names another unit (rule of 25 Dec); the test was older |

## Faults found

| Fault | Fixed on this branch | On main too |
|---|---|---|
| Somebody switched off could still change their password | yes | no |
| One email could hold two roles at two organisations | yes | no |
| Agency offices could not be added or removed (three database functions were missing) | yes | yes, still open there |
| The app said "could not connect" when Google's fonts were blocked | yes | no |
| A branch's name and number of applications: permission denied | yes | yes |
| Unhelpful messages for a mistyped job or certificate address | yes | yes |
| A table could not be added to the change log twice | yes | no |
| Screens three to ten times slower than main | yes | no |
| An application, CoE or agency drawer opened again wrote the old start date back | yes | yes |
| Staff links were refused on test addresses | yes | no |
| A platform administrator's login could open every organisation's application files | yes | no |
| Placing a student is slow (360 classes are written one by one) | yes | yes |
| A class group overfilled when many joined at the same moment | yes | yes |
| Three texts said SLIT to every organisation | yes | no |
| Status settings were not refreshed on open screens | yes | no |
| "This batch is full" although another class had seats | yes | yes |
| "[Total Pages]" in a footer was taken for a payment amount | yes | yes |
| A student's application page made a refused request | yes | yes |
| SLIT's name at a suspended address, and SLIT's prefix in the sample student number | yes | no |
| The privacy notice lay under the application window | yes | yes |
| Creating an organisation from the platform screen always failed | yes | no |
| A new organisation's first administrator got neither an email nor a link | yes | no |
| A student could sign an assessment after its due date and was only then refused | yes | yes |
| An old qualification link opened the wrong folder | yes | yes |
| A known student email had to be typed again | yes | yes |
| Long lists were slow (Applications, Qualifications, Invoices) | yes | yes, Applications |
| The week and month of attendance were slow | yes | yes |
| Staff onboarding: Continue stayed off on the tax step | yes | yes |
| The chatbot could not read a PDF | yes | yes |
| Trainer workspace refused trainers without a CMS account | yes | yes |
| Bookings asked for administrator data for everyone | yes | yes |
| The agency workspace listed students as consultants | yes | yes |
| Long emails and hidden headings made pages wider than a phone | yes | yes |
| The set-password page showed SLIT's RTO and CRICOS numbers to everyone | yes | no |
| The platform page was too wide for a phone | yes | no |
| "Loading courses" went on for ever beside an error | yes | yes |
| 26 of an Editor's 50 menu items led back to the start page | yes | yes |
| "20 h h" on Master calendars | yes | yes |
| The chatbot answered a question that named another website than its own | yes | no |
| Student-only addresses ended in an error page for consultants | yes | yes |
| A new organisation had none of the five standard staff emails | yes | no |
| Every screen of an Editor made three refused requests | yes | yes |
| Somebody switched off at one organisation still showed as Active there and could not be given access again | yes | no |
| "Today" was the server's day: in Melbourne still yesterday until 11 in the morning | yes | yes |
| Adding the first division opened with an empty date and hours | yes | yes |
| A second letterhead design was refused for every organisation but SLIT | yes | no |
| The agency forms and agreement of every organisation carried SLIT's logo, name, ABN and staff | yes | no |
| Somebody who left one organisation was told they were added at another but could not get in | yes | no |
| The thank-you after "Request a new link" on a signing page vanished at once | yes | yes |
| The offer form gave no hint when an organisation has no work location yet | yes | yes |
| While the CMS was loading, the menu of every organisation said "Skyline" for a moment | yes | no |
| Staff and signing emails of another organisation would have used SLIT's mail account and links to SLIT's address (hidden in the lab, where all share one address) | yes | no |
| The email with the code to confirm an address said "Your SLIT code" and "your SLIT application" to every organisation's students | yes | no |
| Typed but unsaved work disappeared when anything else in the system changed: fields placed on an assessment workbook, a master calendar's order, rescheduling rules, other fees, plan library, sender, testing lists and seven more forms | yes | yes |
| The preview of the induction form used SLIT's street address and number format as its sample student | yes | no |
| Two template editors showed SLIT's address, phone, numbers and legal name as sample values to every organisation | yes | no |
| A student under 18 who had signed was still told to sign, and not where to name their parent | yes | yes |
| An organisation that had not set a logo and web address in the invitation rule could not send the student invitation or the parent's link | yes | no |
| Add to session could put a student into an induction session that had been closed before it began, so they stayed Not in a session | yes | yes |
| The course wizard saved Victorian school holidays for an organisation in another state | yes | no |
| The compliance box on a page did not update after the step it was waiting for was done; the page had to be reloaded | yes | yes |
| Approving an agency said "try again in a minute" for ever when background calls are not set up on the system | yes | yes |
| A course fee typed just before Next, Back or Close was thrown away and the old price kept | yes | yes |
| Course wizard wording: "Save and next: payment plan" although fees came next, and a fees note on the payment plan step | yes | yes |
| A second organisation could not make its first student letter: its number 00001 clashed with the first organisation's (the same for certificates, credit notes, commission payment references and aXcelerate notes and documents) | yes | no |
| A resume, and some texts, named the time-zone city (Melbourne or Sydney) as the town of every organisation | yes | no |
| Cards, posters, share pictures, email signatures, staff IDs and enquiry pages used the first organisation's orange for every organisation | yes | no |
| Induction reminder emails said "(Melbourne time)" to every organisation's students, a wrong label in other time zones | yes | no |
| Signed certificates and letters of every organisation recorded "Melbourne, Australia" as the place of signing | yes | no |
| The Social library and its ready-made answers (car tips, Life in Melbourne) were the first organisation's for everybody | yes | no |
| Assessment times were half an hour wrong in time zones with half hours (South Australia, Northern Territory), and ready-filled open and due times were an hour out in winter | yes | yes |
| An invoice or payment could only be linked to a course that already had a payment | yes | yes |
| Finance > Payments counted days in London time: a payment taken before 11 am Melbourne was listed under the day (or month) before and missing from Today; a manual payment showed a made-up time | yes | yes |
| Ten more server functions took the London day of a time: a student released from a class in the morning was missing from the roll of the day before; attendance, commission reports, validation years and the year in reference numbers | yes | yes |
| 156 places showed a saved moment in the computer's own time zone instead of the organisation's | yes | yes |
| Settings & Policies showed no changeable rules in any organisation and a changed rule was not followed in four places | yes | no |
| The Fix link of an AVETMISS problem opened the list of rules instead of the AVETMISS settings (minor) | yes | yes |
| An invited consultant was shown as "Password set" at once, and staff could not send the invitation again | yes | yes, when the invitation is opened from a link or text message |
| A refund could not be recorded as paid for a student without an application here (added by staff or imported); payment-plan, training-plan and moved-unit emails failed the same way | yes | yes |
| "Make the letter" could be pressed while the preview named missing details (minor) | yes | yes |
| When a server function was stopped (too busy, connection cut) the screen said "Edge Function returned a non-2xx status code" | yes | yes, minor |
| After signing an offer, the "Pay initial fees" step silently disappeared when its details could not be loaded (for example many students behind one internet address); it now says so with Try again | yes | yes |
| After approving the application of an agency that had been switched off, the message said it was active although Activate & invite was still to be pressed (minor) | yes | yes |
| Office use of an assessment: a signature drawn with the mouse or a finger was thrown away the moment it was finished, so only a typed one could be used | yes | yes |
| Office use: a refusal was written below the visible part of the form, so the button seemed to do nothing (minor) | yes | yes |
| Finance approvals: a credit note, write-off, fee waiver, refund or debt showed a dash instead of the student's name, and no amount | yes | yes |
| An RTO Manager who is not an Admin saw Invoices in the menu, and the page was refused | yes | yes |
| Settings asked two things an Editor may not read each time it opened (minor, nothing shown) | yes | yes |
| Moving an application to the newest documents right after opening the form could stop with "could not be completed" on a slow server, because the same documents were prepared twice at once; pressing Send again worked (minor) | yes | yes |
| An induction started after 10 pm proposed an end time of the next morning on the same day, and then refused its own proposal | yes | yes |
| Late in the evening in Western Australia, a division further east that was added then had no hours, breaks or place check until midnight, and a department chosen on the job form was not shown until the next day | yes | no |
| The Settings page of an RTO Manager asked the server twice for email settings only an Admin may see (refused, nothing shown) | yes | yes |

## Later

Appearance and ideas noted while testing. None was built.

- The CMS and the portals keep the product's orange for every organisation; an organisation's own colour is used on its website, documents, emails, cards and posters. The table heads of the induction PDF and the student board's screens are still orange.
- The letterhead designer says "No design passed" for a very small logo; it should say the logo is too small.
- The booking page offers public holidays as bookable times. Main does the same.
- Payroll takes about 3 seconds to open with 150 or more active staff. Main does the same.
- A letter whose footer holds the line "student.initial_line" cannot take a new letterhead design; the message says so.
- Payments typed on a hand-made invoice are not part of the refund register. Main does the same.
- The payment details page answers 60 times in 10 minutes for one internet address; a busy campus behind one address could reach it. The page now says so and can be tried again.
- Placing a student takes about 7 seconds on a slow computer, because each class is written one by one with its checks; main takes the same.
- Unused code: adminListJobApplications.
- Three old browser tests of the Document Studio and one of the student document wizard start from screens that were removed; they can be deleted or rewritten.
- Emails of all organisations wait in one queue, oldest first, 20 a call. A very large mailing of one organisation delays the emails of the others for some moments; taking turns would be fairer.
- A letterhead shows empty separators ("| | |") when an organisation has not filled in its phone or email yet.
