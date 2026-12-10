# SLIT Business Rules & Policies

## Adding a policy

1. Identify the existing Admin menu ID. Use the database Admin menu registry or the LMS and Email Management navigation exports for screens already defined there. Keep stable menu IDs when renaming labels.
2. Give the rule a stable identifier. Register its menu, entity, schema version and validation in a forward migration using `public.business_rule_register`. Create a complete, attributed draft when migrating an existing value. New features that need an essential value must remain inactive until SLIT publishes it. Preserve administrator versions and categories on redeployment. A schema change requires an explicit forward migration.
3. Register only the fields a workflow can supply, including typed relationship values resolved by trusted backend code. Definitions contain data only. Provide a fixed server action handler for the supported operation and validate its inputs and any external constraints.
4. Call `public.business_rule_evaluate` from the authorized database command, trigger, or server-side adapter. Authorization must be checked independently. The caller supplies the verified organization scope, stable identifier and real context. Use the same rule for frontend feedback. A configurable rule must have an enforcement point to affect a workflow.
5. Add the identifier, menu, implementation, and test to `scripts/business-rules-registry.json`. Test authorization, draft isolation, publication, effective dates, new values changing real workflow behavior, history, and repeated registration. Complete the pull request checklist.
6. Document continuity explicitly during migration. Where missing values would invalidate a workflow, fail with an actionable configuration error. Keep mandatory legal, security, and integrity controls independent. Validate any SLIT policy against mandatory external bounds and retain the cited source and effective dates.

## Review and release

The CI job `Registry and enforcement` validates registration wiring, scans added lines for likely policies, and runs the isolated PostgreSQL workflow tests. GitHub must require this job and approving code review on `main`. Give the release identity only the access it needs, and gate any manual production deployment on the same checks. A repository workflow alone cannot enforce a branch rule. Confirm the actual ruleset before treating this as a production gate.

For flags, register and wire the business rule, or annotate the candidate with `rule-policy: technical|security|regulatory <classification-id> <reason>` and get review. Add the authoritative source for a regulatory exception. Use `rule-policy: business <registered-id> <reason>` for an already-wired rule. The initial engine has exact-line classifications in `scripts/business-rules-classifications.json`. A changed line is reviewed again. Static matching is a detection aid, so reviewers also inspect unflagged defaults, string comparisons, and decisions.

Apply the specific forward migrations in order before releasing the frontend. Verify the target database identity, migrations, existing roles and Storage limits, then test using a separate fixture or a rolled-back transaction. Never republish the draft merely to make a production smoke test pass. A read-only visit to the sign-in screen does not verify authenticated acceptance.

## First integration

The LMS learning attachment rule `lms.unit_upload_max_bytes` lives under Learning Management → Courses, in the LMS Content & Uploads category. It starts as a review-only draft copied from the Storage bucket. The existing Storage ceiling remains the documented behavior when no rule applies, and it remains the infrastructure ceiling after publication. The database attachment trigger checks the uploaded object's actual Storage metadata. Lower limits govern new attachments and allow editing the titles and visibility of existing ones. Files that already exceed a newly published policy remain accessible under existing permissions. If publication changes between preflight and attachment, the backend rechecks and the UI removes a rejected upload.

Versions use inclusive Melbourne calendar dates. The latest effective start date takes precedence, followed by higher priority and version. Two future versions for the same identifier cannot share a start date and priority. Publishing an inactive version disables the selected rule during its window. An earlier eligible version can become effective again when a temporary version ends. Rollback creates a fresh draft and goes through the same publishing and approval steps. Previously effective second-administrator requirements apply to later changes, including a change to that requirement itself.

See the [source audit](BUSINESS_RULES_AUDIT.md) for follow-on migrations.

## Timetable rescheduling

Open **Administration → Business Rules & Policies → Learning Management → Timetable → Settings → Class rescheduling rules**. The editor keeps the existing default and per-course rule sets, ordered actions, notification messages, and class preview. It uses the existing timetable RPC and applies saves immediately. Versioning these settings and moving their storage into the shared engine are separate from this editor move. Old Timetable Settings links open the same editor.

## Course fees (technical, not configurable)

- FEES-SAVE-BUTTON (owner 2026-12-10, replaces FEES-AUTOSAVE of 2026-12-08 "remove Save fees"): course fees are saved only when a person presses **Save fees** (Discard drops the typing); nothing saves on its own.
- A course without fees is offered the suggested non-tuition fees (Business rule finance.course_fee_suggestions) as a suggestion; "Use suggested fees" only fills the boxes.
- A course without a tuition line shows "No tuition fee set: offer letters and payment plans will show $0" (and "No tuition fee set" in the all-courses list).
- Every course / intake fee save is logged (course_fees_saved / intake_fees_saved: who, when, the lines and the tuition before -> after).
- Deleting a course with fee lines, intakes or applications needs its code typed and a reason (logged as course_deleted); the dialog offers "Make inactive instead".

## Payment plans against the course end (technical, not configurable)

- PLAN-INTAKE-END (owner 2026-12-10): the Plan library preview checks the last instalment against the end date of the dated intake(s) starting on the sample start date (one warning per CoE / VoE intake it runs past); only when no dated intake starts that day does it use the course length (CRICOS weeks), and says so. "Try an intake" lists the coming year's dated intakes with their ends.
- PLAN-QUAL-END (owner 2026-12-10, chart 05A): a student's plan whose last instalment is due after their Qualification end date needs the RTO Manager. A draft like that is not activated by the Admin: "Ask the RTO Manager" sends it to Approvals, and the RTO Manager's approval activates it (only for the schedule that was asked; a draft changed after the ask is refused until asked again). A variation that moves the last due date past the Qualification end goes to the RTO Manager (then the CEO when the total also goes down).
- PLAN-SIDE (owner 2026-12-10): a library plan is for CoE students, VoE students or Both (plans made before: Both). The offer letter and the induction use the active plan of the course matching the student's side (their intake's CoE / VoE); when more than one matches, staff choose: in the offer letter (Payment plan, per course) and, at induction, in the student's Fees & payments (Create plan lists only the matching plans). The Letter of Offer's plan stays the plan used at induction. A CoE / VoE plan's preview is checked against its own side's intakes; the approval summary names the side.
- SCHOLARSHIPS (client 2026-12-10, chart 05A / 05B): a scholarship (Merit, Hardship, Early-bird or Other; an amount, or a percentage of the tuition before scholarships) is added to a student's active plan with a reason and optional evidence and waits for the RTO Manager, then the CEO; nothing changes before both approve (returned ones can be changed and sent again). It reduces the last instalments first (default), spreads equally over the unpaid instalments, or reduces the instalments picked; paid, part-paid or credited instalments are never touched and it is never more than the unpaid tuition. On approval an invoiced unpaid instalment keeps its invoice and gets a credit note (05B); the others are reduced (waived at $0) in a new plan version; the total payable is the tuition less every scholarship. The student gets one email, with the scholarship letter (template "Scholarship letter", edited like the offer letter, built on the server, stored once on the Qualification's documents); staff can resend it. Staff get the task "Fee changed: check PRISMS / CoE" (PRISMS is never changed). The Accountant report has a Scholarships sheet.
- START-CARDS (owner 2026-12-10): when two intakes start on the same day, each start-date card shows its end date (or "Ongoing") and its days and times. An auto-created ongoing intake's start date is hidden from the application form when a dated intake of the same course and side starts that day (the offer letter's fallback list and staff placement are unchanged).

## USI checks (technical, not configurable)

- USI-WIZARD-LOCATE (owner 2026-12-08, replaces part of USI-ADMIN-ONLY of 2026-12-01): the student, and an agent filling the application, may run Locate (find the USI) and Verify on their own application from the wizard's USI screen. Create stays SLIT staff only. Staff still need Admin or RTO Manager. Checks kept on the server: only an application the person can edit, the limits per application and per person (`usi_limits()`), and Switch view refused.
- Permission first: no Registry search before the student's permission is ticked (USI Act). With the USI field empty, the search runs by itself once; after that "Search again".
- A found USI is offered as "Is this yours?" and is not on the application until Yes (`usi_locate_confirm`, permission still needed). The student sees it in full; an agent sees it masked (••••••8788) with "Confirm with the student". After Yes it is the application's USI, so the agent then sees it like any USI on the application.
- TEST applications use the USI test environment (3PT, secrets `EF_USI_TEST_*`) when it is set up, otherwise "USI search isn't available for test applications" and manual entry only. Real applications use the live Registry.
- The wizard asks the town / city of birth on Personal details (required there) before the USI screen. Submitting still re-checks the USI automatically (USI-AUTO-SUBMIT).
