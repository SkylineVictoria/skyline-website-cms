# Decisions made during the build

| # | Decision | Why |
|---|---|---|
| 1 | Isolation sits underneath the existing functions (a role without row-security bypass, one policy per table) instead of editing 4,006 security-definer functions one by one. | A forgotten check then shows nothing instead of another RTO's data. |
| 2 | Every RTO runs the full system SLIT runs. `tenant_request_domain()` always answers "none", so the older, reduced tenant branches stay unused. | Those branches cover a small part of the modules. |
| 3 | The web address in `x-tenant-domain` chooses the RTO; it gives no access. Access needs a live membership in that RTO. | A browser value is only a request. |
| 4 | SLIT's web addresses in the migration: slit.edu.au, www.slit.edu.au, skyline-website-cms.vercel.app. Localhost addresses come only from the demo seed on the BRANCH. | These are the addresses the code already treated as SLIT's. |
| 5 | Staff logins (`cms_users`) stay one row per person; membership per RTO decides what is visible. For somebody working at several RTOs, an RTO admin can switch off access at their own RTO only; role and email changes go through the platform team. | One email keeps one role type across the platform. |
| 6 | An agency is one shared business; each RTO has its own agency record linked to it, with its own agreement, commission, consultants and applications. | Owner decision: shared agencies, separate terms. |
| 7 | An HR staff profile belongs to one RTO; a person employed by two RTOs has two profiles. | Pay, leave and monitoring are separate per RTO. |
| 8 | Child tables get no owner column; their policy asks the parent. | Owner rule: no owner column where the parent proves it. |
| 9 | A Xero organisation id already uses the name `tenant_id` in three HR tables, so their owner column is `rto_id`. | Avoids confusing the two. |
| 10 | README_MULTI_TENANT.md stays untracked. | It is the owner's file and the repository is public. |
| 11 | The page address decides the RTO before the app loads anything. An unknown or suspended address shows a plain page. | No fallback to SLIT. |
| 12 | The organisation switcher opens the other RTO's own address with a one-time sign-in. | One tab is always one RTO, so nothing can mix. |
| 13 | Password, MFA and sign-in changes for a person who works at several RTOs are refused to an RTO admin and done by the platform team. | One RTO must not lock a person out of another. |
| 14 | One email has the same CMS role at every RTO. The RTO Manager permission is separate per RTO, and a new RTO's first administrator gets it. | Owner's one-role rule; the permission itself is a trust each RTO gives. |
| 15 | Platform administrators get no CMS access from that; the platform area is at `/platform` and every action is logged. | Owner decision. |
| 16 | Each file is written down with its RTO (`tenancy.files`). Old SLIT paths stay as they are. | Existing links keep working. |
| 17 | Shared official lists are edited only by the first RTO or the platform. Holidays chosen, letter variables, Document Studio sources and regulatory rules are per RTO. | Official data shared, choices separate. |
| 18 | A new RTO starts with neutral settings, letters and one letterhead with its own name and details, no logo. Its attendance rule outside the office starts as "block". | Never SLIT's wording; the safer start. |
| 19 | Numbers carry the RTO's own letters (HBR0000001). SLIT keeps SK and all its formats. | Owner decision. |
| 20 | Each RTO has its own time zone; SLIT stays Melbourne. | Dates and pay follow the RTO's state. |
| 21 | Parts that can be switched off: agencies, finance, HR, attendance, compliance, communication, support, social, student board, career, digital ID, bookings, assistant, website. Courses, students, admissions, assessments and Document Studio are always on. | The core cannot work without them. |
| 22 | The first organisation cannot be suspended. A suspended RTO answers 403 to browsers and 503 to its computers, which then keep their punches and try again. | No records lost. |
| 23 | A web address is confirmed by a platform administrator with a written note of the evidence. | No DNS access in this build. |
| 24 | Service keys of an RTO are typed into Integrations and kept in the vault, never shown again. SLIT's stay where they are. | SLIT is unchanged; the others never use its keys. |
| 25 | Stripe Connect with direct charges and no Skyline fee; SLIT's Stripe sign-in stays read-only. Microsoft asks for a Microsoft administrator's sign-in before the approval. | Owner decision; proof of who approves. |
| 26 | Website enquiries of the other RTOs use the built-in Social enquiry page. | It already works per RTO. |
| 27 | In built-in texts the word Skyline becomes the RTO's short name; "Skyline Desktop" and "Skyline app" stay. | They are product names. |
| 28 | Timed tasks run once per active RTO; the two checks of the system itself run once. All are off on the BRANCH. | Owner rule 7. |
| 29 | training.gov.au credentials belong to the platform; unit contents are filled per RTO when it imports them. | Official source, separate choice. |
| 30 | Three dormant foreign keys were dropped: the guard on the same tables checks the same links. | They refused valid rows of a second RTO. |
| 31 | The older `tenant_onboard` and `tenant_platform_overview` commands stay in the database; no screen uses them. | Nothing is dropped. |
| 32 | The database part of setting up an RTO and the demo data were built before phase 3. | The modules needed a second RTO to be tested. |
| 33 | Modules were checked by running existing SQL suites as a demo RTO and rolling back. | Quick, and no edited tests. |
| 34 | Desktop app: the API address stays fixed at build; the choice of RTO is kept in Windows Credential Manager; the app restarts on a change and clears sign-ins; the server got one new action, `leave`. | Data never moves between RTOs. |
| 35 | Desktop app: an installation that already has a link or data opens SLIT without asking. So does an old version removed without deleting its data. | Owner decision 6; the second case cannot be told apart. |
| 36 | The 26 migrations became 20270301010000 to 20270301260000, two months after main's latest; later ones start at 20270301015000 and 20270302010000. | A clear gap for main's own work before the merge. |
| 37 | On the BRANCH main's four compliance migrations ran after this build's, adapted to it; on MAIN they are first. The two end states were compared and are the same. | The BRANCH already had the ownership rules. |
| 38 | Each RTO has its own compliance values and policy links. The regulator's default, the legal limit and the source stay the same for all, and no RTO can go looser than the law. | The owner's request. |
| 39 | Removing a person who also works at another RTO takes away only this RTO's access; the sign-in goes with the last one. | One RTO must not lock a person out of another. |
| 40 | The RTO of a verified web address is worked out once per call, and "is this RTO active" once per transaction. | Placing a student took twice as long. Switching an RTO off still stops the next call. |
| 41 | No expected answer was changed for the five cases left in phase2_authorization_red. | They are the owner's to decide. |
| 42 | The journeys used made-up people. Set up by command, not on screen: SLIT's agency, trainer, student and signed offer; the USI marked as checked; the induction; the CEO right of the demo admin; the course calendar applied to SLIT's intake. | The BRANCH sends nothing and has no such records. |
| 43 | A drawer opened from a step of another drawer now uses the whole screen; the training plan no longer says "finished" when the course has no dates. Main has both faults. | Journey 2 could not be finished. |
| 44 | Owner, 31 December 2026: every RTO gets the full menu, so cases 28 and 29 of phase2_authorization_red expect it (old: "Institution" 1 and "Users" 0 for a second RTO; new: "Settings" 1 and "Users" 1). One case added: that user list holds only the RTO's own people. Case 358: the old answer was "not allowed" (42501), the new one is "Registration not found" (P0002). | The refusal stays; a switched-off RTO's registration is not even shown to exist. |
| 45 | Owner, 31 December 2026: functions that answer without signing in. Approved: `rto_by_address`, `rto_profile` (public details), and nine internal helpers the public website itself runs: ctx, pre_request, request_host, module_blocks, file_here, file_new, file_owner, words, zone. Taken away from visitors: here, holiday_shown, may_edit_shared, new_owner, official_on, own_folders (migration 20270302050000). | Each kept one has its reason in the test's list. What a visitor can read was compared before and after at three addresses: no difference. |
| 46 | Case 116 (now numbered 117) stays as it is: main fails it too. | Owner's instruction. |
| 47 | The browser test set-up names the first RTO (its web address on every request it makes itself, its id on the test records it writes). The app and its guards are unchanged. | The set-up wrote records without an RTO, which the database now refuses. |
| 48 | Three functions the history lists as applied (offices of an agency, 20261124101517) were missing from the hosted database, on MAIN too. They are created again by 20270302060000. | The history says applied, the functions were not there; the Offices card failed. |
| 49 | The styles are loaded with the page instead of with the app. | A network that blocks Google's letters made the whole site say it could not connect. |
| 50 | One sign-in has one role at every RTO, enforced on the membership table itself (20270302080000). An invitation or a membership with another role is refused with the sentence Users › Add already uses. When the platform team changes a person's role it changes at each of their RTOs. | Somebody who is an Admin at one RTO and was added as an Editor at another had Admin rights there. |
| 51 | Two browser tests now expect what the owner decided on 2026-11-12 (885a0598): Enroll now is for students only (old: a choice of student, agency or staff), and an agency that registers itself is refused with "by invitation only" (old: an inactive business awaiting review). The question "No" (working with an agent) left the CMS student picker on main on 2026-12-23, so two tests no longer answer it. | Main fails the old versions too. |
| 52 | The access rules' helper functions keep their plan and the RTO of a request is looked up once per transaction (20270302100000). Same conditions, word for word. | Screens were 3 to 10 times slower than main; now most are level with main or faster. |
| 53 | Placing a student uses an index on a class's intake and unit, works out the PreReq units in one go, and reads each business rule once per placement (20270302110000). | 17.3 s became 9.0 s with 21,000 classes; the new PreReq calculation gave the same 846 answers as the old one on 600 made-up courses. |
| 54 | The platform team's sign-in no longer counts for the rules about applications (20270302120000). Setting up an RTO is unchanged. | Decision 15: that account opens no RTO records. The tables already refused it; the files did not. |
| 55 | The dates, CoE and agency drawers of a Qualification close only after the saved record is read back. | Opened again at once, they started from the old values and could write the old start date back. |
| 56 | Staff links accept an RTO's own *.localhost address. | Local demo only; on a real address nothing changes. |
| 57 | Browser tests that used screens main has replaced follow the later owner decisions; every changed answer is listed in TEST_REPORT.md under Changed expected answers. | The same tests fail in the same place on main. |
| 58 | The guard of a class group holds the group's row while it counts the seats (20270302140000). | 20 people saving together all saw a free seat; main has the same fault. |
| 59 | Status settings are read again when somebody comes back to the tab. | Live messages carry no web address, so a person at two RTOs, or without a staff membership, receives none. |
| 60 | Three texts (auditor email, two refusals) use the RTO's own short name (20270302130000). | They said SLIT everywhere. |
| 61 | When the first class of a unit is full, placing a student takes the next class of that unit with a seat in the same batch | The placement stopped with 'This batch is full' although a seat was free. With every class full it still refuses. Changing batch keeps looking at the same cycle first |
| 62 | Page numbers written the older way ([Total Pages]) are page numbers | They were taken for a payment amount, so a letter's footer could not be changed |
| 63 | Helper functions that only other functions use are not callable directly | Nobody needs them from outside; fewer doors to guard |
| 64 | At an unknown or suspended address texts say "this organisation" | It must never show another organisation's name |
| 65 | The privacy notice lies above every drawer | It has to be read before anything is signed |
| 66 | A new organisation without its own email shows the first administrator's link on the screen | The person setting it up hands it over; no other organisation's email is used |
| 67 | Late submission is said at the top of the assessment and Submit is greyed out | The refusal existed; the student only saw it after signing |
| 68 | Lists work out completion, next steps, items and payments only for the rows shown (20270302210000) | Same answers, 14 to 48 times quicker with 2,000 records |
| 69 | The clash check looks only at classes that share a batch, room or trainer (20270302220000) | Same refusals; placing a student with a full timetable went from 12 s to 9 s |
| 70 | The chatbot refuses a question whose website and named organisation differ, as on main. Other functions keep allowing it, because the agency portal names the organisation it works with | Public answers only were involved; the rule existed before and nothing needs it relaxed |
| 71 | Another organisation's Agent Application Form, Referee Check Form and Agent Agreement are neutral copies of SLIT's, printed with that organisation's own logo, name, ABN, RTO number, CRICOS code, address and state law. They cannot be sent until those details are in Website Settings | The files shipped with the site carried SLIT's name, ABN, logo and staff. The clauses are still SLIT's wording: each organisation has them read by its own adviser before real use |
| 72 | The word 'today' is the organisation's own day everywhere (20270302240000 to 280000) | It was the server's day: in Melbourne still yesterday until 11 in the morning |
| 73 | Somebody switched off at one organisation shows as inactive there only and can be given access again; a new organisation starts with the five standard staff email templates | Both were missing for every organisation but SLIT |
| 74 | A new letterhead design replaces the organisation's own standard parts, found by its own names (20270302290000) | The second design was refused for every organisation but SLIT |
| 75 | A change to a person's account never makes them a member of another organisation; somebody who left one organisation can be invited by another and gets in there only (20270302300000) | Joining is its own step; before, the invited person was told they were added but could not get in |
| 76 | Before the server has answered, the CMS of another organisation starts from its own name and empty lists | The built-in starter content is SLIT's and showed for a moment |
| 77 | SLIT's names in outgoing texts are replaced by the organisation's own, also in words an Admin typed | A text copied from SLIT must never leave another organisation with SLIT's name |
| 78 | Mail account, sender and web address are read for every request, never kept while a function starts; a test refuses the old way | A function that is already running serves every organisation, so the first one's settings were kept |
| 79 | A live reload fills in only the fields nobody changed; unsaved typing stays (one shared helper, useKept, in 15 screens) | Screens bring themselves up to date after any change, and the reload also replaced what somebody was still typing |
| 80 | A student under 18 who has signed is told to name their parent or guardian, not to sign again | The old line asked for something already done; the order of signing itself is unchanged |
| 81 | An induction session closed before it began takes no more students | It was picked by itself when its hour was the same; the student then stood in no session |
| 82 | The Victorian school-holiday calendar is offered only to an organisation in Victoria; every other organisation adds its own state's holidays | Another state's holidays would put wrong breaks in its calendars |
| 83 | Letter, certificate, credit-note, commission and aXcelerate numbers are unique within one organisation | Two organisations may use the same number; SLIT's numbers stay as they are |
| 84 | Cards, posters, share pictures, staff IDs and enquiry pages use the organisation's own main colour (dark grey until it chooses one) and its own town | SLIT's orange and Melbourne belong to SLIT. The CMS and portals keep the product's orange |
| 85 | Days and times are always shown and counted in the organisation's own time zone, wherever the computer is | The same record showed a different day on a computer elsewhere |
| 86 | An invited person has no password until they choose one; the server marks the account when it makes it | The sign-in service gives such accounts a hidden random password, which looked like a chosen one |
| 87 | A payment typed on a hand-made invoice stays outside the refund register, as on main | A money rule: the owner decides whether it should count |
| 88 | The keys for background calls (agency approval, automatic letters, holiday update) are not set on the BRANCH | They would let the BRANCH send by itself; an owner action before a demo of those steps |
