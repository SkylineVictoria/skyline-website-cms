import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { anonClient, createAdmin, createAuthUser, createStudentLogin, person, serviceClient, shot, signInAsAdmin, signInThroughTheForm, signedInClient, PASSWORD, signOutEverywhere, rtoOf, sql, choose, selectOf } from "./support";

/**
 * Assessment Management (ASM-01) in the browser, against the LOCAL lab only: an Admin builds and publishes an assessment with two
 * question types, assigns it to a batch; the student completes and submits it with the declaration and gets a receipt; the trainer
 * marks it Satisfactory and records the unit outcome; the student sees the result. Rows are created through SQL fixtures (course,
 * unit, intake, batch, enrolment, trainer profile); everything else goes through the UI and the RPCs it calls.
 */
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one

const RUN = Date.now().toString(36);
/** The units of these tests end in 90 days: a fixed day would pass, and late work is refused. */
const UNIT_END = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
let admin: { email: string };
let student: { email: string; student: string };
let trainer: { email: string; profileId: string };
let otherTrainer: { email: string; profileId: string };
let otherBatchId = "";
let courseId = ""; let unitId = ""; let batchId = "";
let assessmentUrl = "";

/** Places a student in an intake as the system's planner does (manual placements are refused by intake_enrolments_auto_only). */
function enrol(intakeId: string, studentId: string): void {
  // AVETMISS (hosted 20261125025533, 20261126124153): an enrolment needs the student's AVETMISS details; the fixture student has them
  sql(`update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N', details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', coalesce(nullif(split_part(full_name, ' ', 1), ''), 'Test'), 'last_name', coalesce(nullif(split_part(full_name, ' ', 2), ''), 'Student')) || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb where id = '${studentId}'`);
  sql(`begin; select set_config('rto.carry_over_planning', 'on', true); insert into public.intake_enrolments(intake_id, student_id, study_reason_code) values ('${intakeId}', '${studentId}', '01'); commit;`);
}

/** Draws a short signature on the signing pad (ASM-AI-IMPORT stage 3). */
async function drawSignature(page: Page, scope: ReturnType<Page["locator"]> | Page = page): Promise<void> {
  const pad = scope.getByTestId("signature-pad").first();
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error("no signature pad");
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  for (const [x, y] of [[0.3, 0.3], [0.4, 0.7], [0.5, 0.35], [0.65, 0.65], [0.8, 0.4]]) await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 4 });
  await page.mouse.up();
}
/** A signature can be typed or drawn, and opens on Type: these tests draw it. */
async function chooseDraw(scope: ReturnType<Page["locator"]>): Promise<void> {
  const draw = scope.getByRole("tab", { name: "Draw", exact: true });
  if (await draw.count()) await draw.click();
}
/** The walkthrough below (rewritten in phase 2) still uses the old name. */
const startWithDeclaration = (page: Page) => startAttempt(page);
/** Before you start: Start (ASM-IMPORT-SIMPLE: the declaration is the wizard's last step; skipped when the attempt is under way). */
async function startAttempt(page: Page): Promise<void> {
  const before = page.getByTestId("before-you-start");
  await Promise.race([before.waitFor({ timeout: 20_000 }), page.getByTestId("task-page").waitFor({ timeout: 20_000 })]).catch(() => undefined);
  if (!(await before.isVisible())) return;
  await page.getByTestId("start-task").click();
  await expect(page.getByTestId("task-page")).toBeVisible({ timeout: 20_000 });
}
/** Answers every visible field of the open task page (text, dates, numbers, first radio of each group, check boxes). */
async function answerTaskPage(page: Page, tag: string): Promise<void> {
  const form = page.locator("[data-testid=task-page] [data-question]");
  // an upload item gets one small PDF (once); first, because an upload reloads the attempt (typed text waits for its autosave)
  for (const q of await form.filter({ has: page.locator("input[type=file]") }).all()) {
    if ((await q.textContent())?.includes("evidence.pdf")) continue;
    await q.locator("input[type=file]").first().setInputFiles({ name: "evidence.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") });
    await expect(q).toContainText("evidence.pdf", { timeout: 20_000 });
  }
  // ASM-IMPORT-SIMPLE: a form question's box starts with its printed fields (the prefill): the answer is written after them
  for (const box of await form.locator("textarea:visible").all()) { const v = await box.inputValue(); if (!v.includes(tag)) await box.fill(v ? `${v}\n${tag} answer` : `${tag} answer`); }
  for (const box of await form.locator("input[type=text]:visible, input:not([type]):visible").all()) if (!(await box.inputValue())) await box.fill(tag);
  for (const box of await form.locator("input[type=date]:visible").all()) await box.fill("2026-11-20");
  for (const box of await form.locator("input[type=number]:visible").all()) if (!(await box.inputValue())) await box.fill("1");
  const seen = new Set<string>();
  for (const radio of await form.locator("input[type=radio]:visible").all()) { const name = (await radio.getAttribute("name")) ?? ""; if (!seen.has(name)) { seen.add(name); await radio.check(); } }
  for (const box of await form.locator("input[type=checkbox]:visible").all()) await box.check();
  const more = page.getByRole("button", { name: /^\+ \d+ more parts/ });
  for (let k = 0; k < 50 && (await more.count()); k += 1) await more.first().click();
  for (const box of await form.locator("input:not([type]):visible, input[type=text]:visible").all()) if (!(await box.inputValue())) await box.fill(tag);
}
/** Every step answered page by page, then the declaration step: tick "my own work", the name, Submit; returns the receipt number. */
async function answerAllAndSubmit(page: Page, tag: string): Promise<string> {
  for (let i = 0; i < 40; i += 1) {
    await answerTaskPage(page, tag);
    await page.waitForTimeout(1200); // autosave
    const next = page.getByTestId("next");
    const label = (await next.textContent()) ?? "";
    await next.click();
    if (/Declaration/.test(label)) break;
  }
  await expect(page.getByTestId("declare-submit")).toBeVisible();
  await expect(page.getByTestId("submit")).toBeDisabled(); // nothing is submitted before the declaration is ticked
  await page.getByTestId("declare").check();
  const name = page.getByTestId("declare-name");
  if (!(await name.inputValue())) await name.fill("E2E Student");
  await expect(page.getByTestId("declare-date")).toHaveText(/\d/);
  await page.getByTestId("submit").click();
  const receipt = page.getByText(/receipt ASM-\d{4}-\d{6}/i).first();
  await expect(receipt).toBeVisible({ timeout: 20_000 });
  return ((await receipt.textContent()) ?? "").match(/ASM-\d{4}-\d{6}/)?.[0] ?? "";
}

/**
 * The marking desk: marks every question Satisfactory Yes / No, the first by keyboard (S / N), the rest with the large buttons;
 * `notSatisfactory(eyebrow)` says which questions get N (eyebrow "Assessment Task - 2 · Q2.1.1"). Assessor checklists are ticked.
 */
async function markOnDesk(page: Page, notSatisfactory: (eyebrow: string) => boolean = () => false, shotName?: string): Promise<void> {
  await expect(page.getByTestId("marking-desk")).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 300; i += 1) {
    const counter = (await page.getByTestId("marked-count").textContent()) ?? "";
    const m = /(\d+) of (\d+) marked/.exec(counter);
    if (m && m[1] === m[2]) break;
    for (const r of await page.getByLabel("Observed", { exact: true }).all()) if (!(await r.isChecked())) await r.check();
    const eyebrow = (await page.locator("[data-testid=marking-desk] [data-question] p").first().textContent()) ?? "";
    const no = notSatisfactory(eyebrow);
    if (i === 0) {
      if (shotName && process.env.E2E_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, `${shotName}.png`) });
      await page.locator("body").click({ position: { x: 5, y: 5 } });
      await page.keyboard.press(no ? "n" : "s");
    } else await page.getByTestId(no ? "mark-n" : "mark-s").click();
    await expect(page.getByTestId("marked-count")).not.toHaveText(counter, { timeout: 10_000 });
  }
  await expect(page.getByTestId("finish-sign-off")).toBeEnabled();
  await page.getByTestId("finish-sign-off").click();
  await expect(page.getByTestId("sign-off")).toBeVisible();
}
/**
 * The sign-off: the task results are automatic (no click per task), the overall outcome is the suggestion unless `outcome` picks
 * one, the overall comment, the assessor declaration and signature, Sign & release results.
 */
async function signOffAndRelease(page: Page, feedback: string, shotName?: string, outcome?: "S" | "NYS"): Promise<void> {
  await expect(page.getByTestId("results-sheet-task").locator("textarea")).toHaveCount(0);
  if (outcome) await page.getByTestId(`overall-${outcome}`).click();
  await page.getByTestId("overall-comment").fill(feedback);
  await page.getByTestId("assessor-declare").check();
  const saved = page.getByTestId("assessor-declaration").getByText("Your saved signature");
  if (!(await saved.isVisible().catch(() => false))) await drawSignature(page, page.getByTestId("assessor-declaration"));
  if (shotName && process.env.E2E_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, `${shotName}.png`), fullPage: true });
  await page.getByTestId("sign-release").click();
  await expect(page.getByText(/Results released/)).toBeVisible({ timeout: 30_000 });
}

/** ASM-BUILDER: a section's "+ Add" menu > Add question, a type from the palette, then the question text in the row editor. */
async function addQuestion(page: Page, type: string, text: string): Promise<void> {
  await page.getByTestId("section-add").first().click();
  await page.getByRole("menuitem", { name: "Add question" }).click();
  await page.getByTestId(`palette-${type}`).click();
  await page.getByTestId("row-editor").getByLabel("Question text").fill(text);
}

async function signInStaff(page: Page, email: string, path: string): Promise<void> {
  await signOutEverywhere(page);
  await signInThroughTheForm(page, email);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.goto(path);
}

test.beforeAll(async () => {
  admin = await createAdmin("asm-admin");
  sql(`update public.cms_users set rto_manager = true where email = '${admin.email}'`);
  courseId = `course-e2e-asm-${RUN}`;
  // a course is published only when reportable (AVETMISS fields) with a unit and an intake: inserted as Draft, published below
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${courseId}', 'e2e-asm-${RUN}', 'E2E${RUN.slice(-4).toUpperCase()}', 'E2E Assessment Course ${RUN}', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III')`);
  unitId = `unit-e2e-asm-${RUN}`;
  sql(`insert into public.cms_course_units(id, course_id, code, name) values ('${unitId}', '${courseId}', 'E2EU1', 'Work safely in the lab')`);
  const intakeId = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${courseId}', date '2026-01-05', date '${UNIT_END}', 'Jan 2026') returning id`).split("\n")[0];
  sql(`insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${intakeId}', '${unitId}', date '2026-01-05', date '${UNIT_END}')`);
  sql(`insert into public.course_fee_items(course_id, item_type, label, amount_cents, included_in_total, refundable) values ('${courseId}', 'tuition', 'Tuition', 100000, true, false)`); // a published course has its fee
  sql(`update public.cms_courses set status = 'Published' where id = '${courseId}'`);
  // INTAKE-REPLACES-BATCH (2026-11-19): the intake is the class group (G1); a second intake of the course is G2
  batchId = intakeId;
  sql(`update public.course_intakes set label = 'G1' where id = '${intakeId}'`);
  student = await createStudentLogin("asm-student");
  enrol(batchId, student.student);
  const t = person("asm-trainer");
  const trainerAuth = await createAuthUser(t.email);
  const profileId = sql(`alter table hr.staff_profiles disable trigger staff_status_guard;
    insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, phone_e164, status) values ('${trainerAuth}', 'Tara', 'Trainer', '${t.email}', '${t.phone}', 'active') returning id;
    alter table hr.staff_profiles enable trigger staff_status_guard;`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l)) ?? "";
  trainer = { email: t.email, profileId };
  sql(`insert into public.intake_trainers(intake_id, staff_id) values ('${batchId}', '${profileId}')`);
  // D-22: marking needs the trainer role on the staff record (require_trainer_role defaults to true)
  sql(`insert into hr.staff_roles(profile_id, role, granted_by) values ('${profileId}', 'trainer', '${trainerAuth}')`);
  // a second batch on the same intake with its own trainer, who must never reach G1's work
  otherBatchId = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${courseId}', date '2026-01-05', date '${UNIT_END}', 'G2') returning id`).split("\n")[0];
  sql(`insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${otherBatchId}', '${unitId}', date '2026-01-05', date '${UNIT_END}')`);
  const o = person("asm-trainer-other");
  const otherAuth = await createAuthUser(o.email);
  const otherProfile = sql(`alter table hr.staff_profiles disable trigger staff_status_guard;
    insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, phone_e164, status) values ('${otherAuth}', 'Tom', 'Trainer', '${o.email}', '${o.phone}', 'active') returning id;
    alter table hr.staff_profiles enable trigger staff_status_guard;`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l)) ?? "";
  otherTrainer = { email: o.email, profileId: otherProfile };
  sql(`insert into public.intake_trainers(intake_id, staff_id) values ('${otherBatchId}', '${otherProfile}')`);
  sql(`insert into hr.staff_roles(profile_id, role, granted_by) values ('${otherProfile}', 'trainer', '${otherAuth}')`);
});

// ASM-PDF-TEMPLATE phase 2 (2026-11-26): the student answers on the workbook PDF itself (both workbooks when they are on this machine)
const workbook = (name: string, env?: string) => [env ? process.env[env] : undefined, name, path.join(os.homedir(), "Downloads", name)].find((p) => p && existsSync(p));
const RII_PDF = workbook("DNT_RII50520_RIICWD525E_Select Pavement surfacing.pdf", "ASM_WORKBOOK");
const CPC_PDF = workbook("CPC30620_CPCCPD2012_Use painting and decorating tools and equipment.pdf", "ASM_WORKBOOK_2");
const GRID = "[data-testid=answer-table] [data-testid=table-grid]";

/**
 * Add assessment from the unit (the workbook comes on the PDF template tab): unit, Next (ASM-QUAL-ASSIGN: who gets it and on which
 * dates, for review; nothing to choose), Create. Returns the assessment's address and id.
 */
async function createFromUnit(page: Page, course: string, unit: string): Promise<{ url: string; id: string }> {
  await page.goto("/admin/assessments");
  await page.getByRole("button", { name: "New assessment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add assessment" });
  await dialog.getByTestId("new-assessment-skip").click(); // the unit first, the workbook on the PDF template tab
  await choose(dialog.getByLabel("Qualification"), course);
  await choose(dialog.getByLabel("Unit"), unit);
  await dialog.getByTestId("new-assessment-next").click();
  await expect(dialog.getByTestId("new-assessment-dates")).toBeVisible();
  await dialog.getByTestId("create-assessment").click();
  const id = await openedAssessment(page);
  return { url: `/admin/assessments/${id}`, id };
}

/**
 * ASSESSMENT-PANEL (2026-12-04): the assessment that just opened, in the drawer over the list (?assessment=<id>) or at its own address
 * (/admin/assessments/<id>, which opens the same drawer). not: wait for another one than this (a copy).
 */
async function openedAssessment(page: Page, not = ""): Promise<string> {
  // the drawer over a unit's resources keeps the unit's address: its id is on the drawer itself
  const idOf = (u: URL) => u.searchParams.get("assessment") ?? /\/admin\/assessments\/([0-9a-f-]{36})/.exec(u.pathname)?.[1] ?? "";
  const current = async () => idOf(new URL(page.url())) || (await page.getByTestId("assessment-panel").first().getAttribute("data-assessment-id", { timeout: 1_000 }).catch(() => null)) || "";
  await expect.poll(async () => { const id = await current(); return Boolean(id) && id !== not; }, { timeout: 30_000 }).toBe(true);
  return current();
}

/** ASM-QUAL-ASSIGN: a student's own assignment of an assessment (one per student, from their Qualification). */
const assignmentFor = (assessmentId: string, studentId: string) =>
  sql(`select id from public.asm_assignments where assessment_id = '${assessmentId}' and only_student_id = '${studentId}' and from_qualification and status <> 'cancelled'`);

/**
 * WORKBOOK-UNIT-EXACT (owner 2026-12-24): a workbook of another unit cannot be saved or kept. The test unit then gets the workbook's own code
 * (as if it had been the right unit) and the file is chosen again.
 */
async function rightUnit(page: Page, id: string, unit: string, file: string): Promise<void> {
  await expect.poll(async () => (await page.getByTestId("unit-mismatch").count()) > 0 || await page.getByTestId("pdf-template-save").isEnabled(), { timeout: 60_000 }).toBe(true);
  if (!await page.getByTestId("unit-mismatch").count()) return;
  const text = (await page.getByTestId("unit-mismatch").innerText()).trim();
  const [, found, chosen] = /This workbook is for ([A-Z0-9]+)\. You chose ([A-Z0-9]+)\. Upload the right file or switch to \1\./.exec(text) ?? [];
  expect(found, text).toBeTruthy(); expect(chosen).not.toBe(found);
  await expect(page.getByTestId("unit-keep")).toHaveCount(0);
  await expect(page.getByTestId("pdf-template-save")).toBeDisabled();
  // another test's unit of the same course may hold the workbook's code: a course has each code once
  sql(`update public.cms_course_units set code = 'E2EF' || upper(substr(md5(id), 1, 5)) where code = '${found}' and id <> '${unit}' and course_id = (select course_id from public.cms_course_units where id = '${unit}')`);
  sql(`update public.cms_course_units set code = '${found}' where id = '${unit}'`);
  await page.goto(`/admin/assessments/${id}?tab=pdf`);
  await page.getByTestId("pdf-template-file").setInputFiles(file);
  await expect(page.getByTestId("pdf-template-save")).toBeEnabled({ timeout: 120_000 });
  await expect(page.getByTestId("unit-mismatch")).toHaveCount(0);
}

/**
 * The admin adds an assessment, uploads the workbook on the PDF template tab and publishes it; returns the G1 student's assignment.
 * ASM-QUAL-ASSIGN (owner 2026-12-02): there is no Assign step: the student gets it from their Qualification, on the unit's dates on
 * G1's calendar. G1's trainer marks as a named assessor (an intake trainer is not the assessor of a per-student assignment).
 */
async function publishWorkbook(page: Page, file: string, questions: number): Promise<string> {
  await signInAsAdmin(page, admin.email);
  const { url, id } = await createFromUnit(page, courseId, unitId);
  await page.goto(`${url}?tab=pdf`);
  await page.getByTestId("pdf-template-file").setInputFiles(file);
  await expect(page.getByTestId("pdf-template-summary")).toContainText(`${questions} questions`, { timeout: 90_000 });
  await rightUnit(page, id, unitId, file);
  await page.getByTestId("pdf-template-save").click();
  await expect(page.getByTestId("pdf-template-summary")).not.toContainText("Not saved", { timeout: 30_000 });
  await page.getByTestId("publish-version").click();
  await page.getByRole("button", { name: "Publish", exact: true }).last().click();
  await expect(page.getByTestId("status-badge")).toHaveText("Published", { timeout: 15_000 });
  // the named assessor, as Settings > Named assessors saves it (the lab lists many "Tara Trainer"s, so by id through the same call)
  const named = await (await signedInClient(admin.email)).rpc("asm_qual_assessors_set", { p_assessment: id, p_staff: [trainer.profileId] });
  expect(named.error?.message ?? "").toBe("");
  await expect.poll(() => assignmentFor(id, student.student), { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/);
  const assignment = assignmentFor(id, student.student);
  expect(sql(`select count(*) from public.asm_assignments where assessment_id = '${id}' and status <> 'cancelled'`)).toBe("1"); // G1's student only
  // dates from the unit on G1's calendar (intake_units): opens on its first day, due on its last at 23:59, late until = due (0 grace days)
  expect(sql(`select dates_source || ':' || (available_from = (date '2026-01-05')::timestamp at time zone public.institution_tz())::text || ':' || (due_at = (date '${UNIT_END}' + 1)::timestamp at time zone public.institution_tz() - interval '1 minute')::text || ':' || (late_until = due_at)::text from public.asm_assignments where id = '${assignment}'`)).toBe("master:true:true:true");
  await page.goto(`${url}?tab=assignments`);
  const row = page.locator(`[data-testid=qual-row][data-student="${student.student}"]`);
  await expect(row.getByTestId("qual-source")).toContainText("Dates from master calendar", { timeout: 15_000 });
  await expect(row).toContainText("Tara Trainer (named)");
  return assignment;
}

/** Fills the step on screen as the rules ask: every text answer; every cell of a table with printed rows; the first row of a blank-row table. */
async function answerStep(page: Page, text: string): Promise<void> {
  const q = page.getByTestId("step-question");
  for (const input of await q.locator("[data-testid=answer-text], [data-testid=answer-line]").all()) await input.fill(text);
  for (const grid of await q.locator(GRID).all()) {
    const fixed = (await grid.locator("tbody th").count()) > 0;
    const cells = fixed ? grid.getByTestId("table-cell") : grid.locator("tbody tr").first().getByTestId("table-cell");
    for (const cell of await cells.all()) await cell.fill(text);
  }
}
const CPC_KEYS = ["1.1", "1.2", "1.3", "2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10", "2.11"];
let cpcAssignment = "";
let riiAssignment = "";
const STUDENT_RPC = "**/rest/v1/rpc/asm_student";
/** Makes the student's draft_save answer as the server would when it fails (every other student call goes through). */
async function failDraftSave(page: Page, status: number, body: { code: string; message: string }): Promise<void> {
  await page.route(STUDENT_RPC, async (route) => {
    const data = route.request().postDataJSON() as { p_action?: string } | null;
    if (data?.p_action === "draft_save") await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ...body, details: null, hint: null }) });
    else await route.continue();
  });
}

/** Marks a question in the marking view: picked in the side panel, then the large Yes / No (and the comment) of the Questions view. */
async function markQuestion(page: Page, key: string, outcome: "S" | "NYS", comment?: string): Promise<void> {
  await page.locator(`[data-testid=marking-question][data-key='${key}'] button`).first().click();
  await expect(page.getByTestId("question-marker")).toHaveAttribute("data-key", key);
  await page.getByTestId(`q-mark-${outcome}`).click();
  if (comment) await page.getByTestId("q-comment").fill(comment);
  await expect(page.locator(`[data-testid=marking-question][data-key='${key}']`).getByTestId("mark-status")).toHaveAttribute("data-outcome", outcome);
}

/** Ticks every Evidence Outcome row of the marking checklists (Yes or No) on the page. */
async function tickEvidence(page: Page, option: "yes" | "no"): Promise<void> {
  const rows = page.locator(`[data-testid=trainer-field][data-checklist=evidence][data-option=${option}]`);
  await expect(rows).toHaveCount(13);
  for (const row of await rows.all()) { await row.scrollIntoViewIfNeeded(); await row.click(); }
}

/** The privacy notice (NCVER) is read once before the student can sign anything. */
async function readNotice(page: Page): Promise<void> {
  const notice = page.getByRole("button", { name: "I have read this notice" });
  await notice.waitFor({ timeout: 6_000 }).then(async () => { await notice.click(); await expect(page.getByTestId("privacy-notice")).toHaveCount(0, { timeout: 15_000 }); }, () => undefined);
}
/** Signs the declaration on screen: the first time drawn (kept as the saved signature), then one tap. */
async function signHere(page: Page, scope: ReturnType<Page["locator"]>): Promise<void> {
  await readNotice(page);
  // the saved signature is looked up first: wait for the Sign button before deciding whether to draw
  await expect(scope.getByTestId("sign-button")).toBeVisible({ timeout: 15_000 });
  await chooseDraw(scope);
  if (await scope.getByTestId("signature-pad").count()) await drawSignature(page, scope);
  await scope.getByTestId("sign-button").click();
}

// ASM-PREVIEW-AFTER-SAVE (owner 2026-11-26): Preview as learner and Publish stayed disabled after Save draft until the page was reloaded
test("PDF-WORKBOOK Save draft enables Preview as learner and Publish without a reload", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(180_000);
  await signInAsAdmin(page, admin.email);
  const { id } = await createFromUnit(page, courseId, unitId);
  await expect(page.getByTestId("preview-learner")).toBeDisabled();
  await page.getByTestId("pdf-template-file").setInputFiles(CPC_PDF!);
  await expect(page.getByTestId("pdf-template-summary")).toContainText("14 questions", { timeout: 90_000 });
  await rightUnit(page, id, unitId, CPC_PDF!);
  await expect(page.getByTestId("preview-learner")).toBeDisabled(); // nothing saved yet
  // a slow workbook download (hosted: 6 MB) must not hold the header back: the refresh after saving never waits for the PDF
  let downloads = 0;
  await page.route("**/storage/v1/object/**/assessment-templates/**", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    downloads++; await new Promise((r) => setTimeout(r, 20_000)); return route.continue().catch(() => undefined);
  });
  await page.getByTestId("pdf-template-save").click();
  await expect.poll(() => sql(`select count(*) from public.asm_versions where assessment_id = '${id}' and template is not null`), { timeout: 30_000 }).toBe("1");
  // the same page, no reload: the header follows the saved draft
  await expect(page.getByTestId("preview-learner")).toBeEnabled({ timeout: 5_000 });
  await expect(page.getByTestId("publish-version")).toBeEnabled({ timeout: 5_000 });
  await expect(page.getByTestId("header-line")).toContainText("14 questions on the workbook");
  expect(downloads).toBe(0); // the saved workbook is the one in memory: not downloaded again
  await page.unroute("**/storage/v1/object/**/assessment-templates/**");
  await page.getByTestId("preview-learner").click();
  await expect(page.getByTestId("learner-preview").getByTestId("wizard-step-count")).toHaveText(/^Step 1 of \d+$/, { timeout: 60_000 });
  await page.getByTestId("preview-close").click();
  await expect(page.getByTestId("learner-preview")).toHaveCount(0);
  sql(`delete from public.asm_assessments where id = '${id}'`);
});

// UPLOAD-FIRST Add assessment (owner 2026-11-26): the workbook first, its qualification and unit read from its first pages and prefilled
// ASM-FILE-WORKBOOK (owner 2026-12-04: "When an assessment is created from a file ... that PDF must become its workbook automatically ...
// Don't re-upload. Use the stored file."): Create assessment from this file reads the stored PDF in the PDF template tab and saves it on the
// draft (never published).
test("PDF-WORKBOOK create from a unit file: the stored PDF becomes the draft's workbook, read and saved, not published", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(240_000);
  const fileUnit = `unit-e2e-asm-file-${RUN}`;
  sql(`update public.cms_course_units set code = 'E2EU1' where id = '${unitId}'`); // an earlier test may have given it the workbook's code
  sql(`insert into public.cms_course_units(id, course_id, code, name) values ('${fileUnit}', '${courseId}', 'CPCCPD2012', 'Use painting and decorating tools and equipment')`);
  const job = sql(`insert into public.lms_resource_imports(tenant_id, created_by) select tenant_id, (select id from auth.users where email = '${admin.email}') from public.cms_course_units where id = '${fileUnit}' returning id`).split("\n")[0];
  const title = `ZZ File Pack ${RUN}`;
  sql(`with f as (insert into public.lms_resource_import_files(import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
      ('${job}', '${title}.pdf', 'ZZ pack.zip/Student/${title}.pdf', '${job}/w', 100, 'pdf', 'imported', 'sha-zz-file-pack-${RUN}', '{"category":"assessment","confidentiality":"student_safe","unitCode":"CPCCPD2012"}')
      returning id, sha256)
    insert into public.lms_unit_resources(tenant_id, unit_id, file_id, title, category, audience, security_hold, sha256, published_at)
    select u.tenant_id, u.id, f.id, '${title}', 'assessment', 'staff', false, f.sha256, now() from f, public.cms_course_units u where u.id = '${fileUnit}'`);
  const stored = await serviceClient().storage.from("lms-bulk-resources").upload(`${job}/w`, new Blob([readFileSync(CPC_PDF!)], { type: "application/pdf" }));
  expect(stored.error).toBeNull();
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/lms/units?course=${encodeURIComponent(courseId)}&unit=${encodeURIComponent(fileUnit)}`);
  await page.getByRole("button", { name: /^Assessments (0 assessments · )?1 file$/ }).click({ timeout: 30_000 });
  await page.locator("tr").filter({ hasText: title }).getByRole("button", { name: "Create assessment from this file" }).click();
  // the drawer opens on the PDF template tab with the stored PDF read: no upload by the person
  await expect(page.getByTestId("assessment-panel")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("pdf-template-summary")).toContainText("14 questions", { timeout: 120_000 });
  const id = sql(`select id from public.asm_assessments where title = '${title}'`);
  await expect.poll(() => sql(`select count(*) from public.asm_versions where assessment_id = '${id}' and status = 'draft' and template is not null`), { timeout: 60_000 }).toBe("1");
  expect(sql(`select count(*) from public.asm_versions where assessment_id = '${id}' and status = 'published'`), "never published").toBe("0");
  await expect(page.getByTestId("status-badge")).toHaveText("Draft");
  await shot(page, "assessment-workbook-from-unit-file");
  await page.keyboard.press("Escape");
  const row = page.getByTestId("unit-assessment-row").filter({ hasText: title });
  await expect(row).toContainText("Workbook PDF · 14 questions", { timeout: 30_000 });
  await expect(row.getByTestId("unit-assessment-use-pdf")).toHaveCount(0);
  await expect(row.getByTestId("unit-assessment-file")).toContainText(`${title}.pdf`);
});

test("PDF-WORKBOOK upload-first Add assessment: CPCCPD2012 prefills CPC30620 and the unit, opens with the workbook attached; from a unit a mismatch asks Switch or Keep", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(240_000);
  // the qualification and unit the workbook names, in the lab once (course code and unit code per course are unique)
  let cpcCourse = sql(`select id from public.cms_courses where code = 'CPC30620'`);
  if (!cpcCourse) { cpcCourse = `course-e2e-cpc30620${process.env.E2E_RTO ? `-${process.env.E2E_RTO}` : ""}`; sql(`insert into public.cms_courses(id, slug, code, name, status) values ('${cpcCourse}', 'e2e-cpc30620', 'CPC30620', 'Certificate III in Painting and Decorating', 'Draft')`); }
  let cpcUnit = sql(`select id from public.cms_course_units where course_id = '${cpcCourse}' and code = 'CPCCPD2012'`);
  if (!cpcUnit) { cpcUnit = `unit-e2e-cpccpd2012${process.env.E2E_RTO ? `-${process.env.E2E_RTO}` : ""}`; sql(`insert into public.cms_course_units(id, course_id, code, name) values ('${cpcUnit}', '${cpcCourse}', 'CPCCPD2012', 'Use painting and decorating tools and equipment')`); }
  sql(`update public.cms_course_units set is_active = true where id = '${cpcUnit}'`);
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/assessments");
  await page.getByRole("button", { name: "New assessment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add assessment" });
  await expect(dialog.getByTestId("new-assessment-upload")).toContainText("Upload workbook PDF"); // the first step
  await expect(dialog.getByRole("combobox", { name: "Qualification" })).toHaveCount(0);
  await dialog.getByTestId("new-assessment-file").setInputFiles(CPC_PDF!);
  await expect(dialog.getByRole("combobox", { name: "Qualification" })).toContainText("CPC30620", { timeout: 30_000 });
  await expect(dialog.getByRole("combobox", { name: "Unit" })).toContainText("CPCCPD2012", { timeout: 15_000 });
  await expect(selectOf(dialog.getByRole("combobox", { name: "Qualification" }))).toHaveValue(cpcCourse);
  await expect(selectOf(dialog.getByRole("combobox", { name: "Unit" }))).toHaveValue(cpcUnit);
  await expect(dialog.getByTestId("new-assessment-found")).toContainText("CPC30620 · CPCCPD2012");
  await expect(dialog.getByTestId("new-assessment-note")).toHaveCount(0);
  await expect(dialog.getByTestId("new-assessment-workbook")).toContainText("CPCCPD2012");
  await dialog.getByTestId("new-assessment-next").click(); // ASM-QUAL-ASSIGN: who gets it and on which dates, for review
  await expect(dialog.getByTestId("new-assessment-dates")).toBeVisible();
  await dialog.getByTestId("create-assessment").click();
  const first = await openedAssessment(page);
  // the workbook is already attached: read on the PDF template tab without choosing it again, no unit question
  await expect(page.getByTestId("pdf-template-summary")).toContainText("14 questions", { timeout: 90_000 });
  await expect(page.getByTestId("pdf-template-save")).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("unit-mismatch")).toHaveCount(0);
  await page.getByTestId("pdf-template-save").click();
  await expect(page.getByTestId("preview-learner")).toBeEnabled({ timeout: 15_000 });
  expect(sql(`select a.course_id || ':' || a.unit_id || ':' || jsonb_array_length(v.template->'questions') from public.asm_assessments a join public.asm_versions v on v.assessment_id = a.id where a.id = '${first}'`)).toBe(`${cpcCourse}:${cpcUnit}:14`);

  // a workbook whose codes are not in Skyline: the boxes stay empty with a note (the lab's other course has neither code)
  sql(`update public.cms_course_units set is_active = false where id = '${cpcUnit}'`);
  await page.goto("/admin/assessments");
  await page.getByRole("button", { name: "New assessment" }).first().click();
  await dialog.getByTestId("new-assessment-file").setInputFiles(CPC_PDF!);
  await expect(dialog.getByTestId("new-assessment-note")).toContainText(/CPCCPD2012 \(read from the workbook\) is not a unit of CPC30620 in \S+: choose the unit\./, { timeout: 30_000 });
  await expect(selectOf(dialog.getByRole("combobox", { name: "Unit" }))).toHaveValue("");
  await expect(dialog.getByTestId("new-assessment-next")).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  sql(`update public.cms_course_units set is_active = true where id = '${cpcUnit}'`);

  sql(`update public.cms_course_units set code = 'E2EU1' where id = '${unitId}'`); // an earlier test may have given it the workbook's code
  // opened from a unit (LMS > Units > E2EU1 > Resources > Assessments > + Create assessment, since UNIT-TABS has no Assessment setup tab;
  // LMS > Assessments lists only courses whose setup is finished, the e2e course is not): still upload-first; the workbook names CPCCPD2012, so Switch or Keep
  await page.goto(`/admin/lms/units?course=${encodeURIComponent(courseId)}&unit=${encodeURIComponent(unitId)}`);
  await page.getByRole("button", { name: /^Assessments [0-9]+ files?$/ }).click({ timeout: 30_000 });
  await page.getByTestId("unit-assessment-create").click({ timeout: 30_000 });
  await expect(dialog.getByTestId("new-assessment-upload")).toBeVisible();
  await dialog.getByTestId("new-assessment-file").setInputFiles(CPC_PDF!);
  await expect(dialog.getByTestId("new-assessment-note")).toContainText("This workbook is for CPCCPD2012. You chose E2EU1.", { timeout: 30_000 });
  await expect(selectOf(dialog.getByRole("combobox", { name: "Unit" }))).toHaveValue(unitId); // the unit it was opened from
  await dialog.getByTestId("new-assessment-next").click();
  await dialog.getByTestId("create-assessment").click();
  const second = await openedAssessment(page);
  await expect(page.getByTestId("unit-mismatch")).toContainText("This workbook is for CPCCPD2012. You chose E2EU1. Upload the right file or switch to CPCCPD2012.", { timeout: 90_000 });
  await expect(page.getByTestId("pdf-template-save")).toBeDisabled();
  await expect(page.getByTestId("unit-keep")).toHaveCount(0);
  await shot(page, "workbook-other-unit-blocked");
  // the server refuses it too, whoever calls
  expect(sql(`do $$ begin update public.asm_versions set template = jsonb_build_object('pdf', jsonb_build_object('path', '${second}/x.pdf', 'sha256', 'zz', 'unitCode', 'CPCCPD2012')) where assessment_id = '${second}'; raise exception 'saved'; exception when check_violation then null; end $$; select 'refused'`)).toContain("refused");
  for (const id of [first, second]) sql(`delete from public.asm_assessments where id = '${id}'`);
});

test("PDF-WORKBOOK CPCCPD2012 on its workbook: questions cropped from the PDF, tables as grids or cards, autosave, review, one signature at submission", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(600_000);
  cpcAssignment = await publishWorkbook(page, CPC_PDF!, 14);
  const base = `/agency/assessments/${cpcAssignment}`;
  await signInStaff(page, student.email, base);
  await expect(page.getByTestId("pdf-wizard")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("wizard-step-count")).toHaveText("Step 1 of 21");
  await expect(page.getByTestId("record-fields")).toContainText(student.email);
  // a question (ASM-QUESTION-TEXT-ONLY): always its words read from the PDF (no Workbook / Text switch), the label once as the
  // heading, Open full page as the only way to the printed page; the answer, its word count
  await readNotice(page);
  await page.goto(`${base}?step=q-1.1`);
  await expect(page.getByTestId("question-text")).toHaveText("Outline the safety requirements relevant to using painting and decorating tools and equipment.", { timeout: 30_000 });
  await expect(page.getByTestId("question-heading")).toHaveText("Q1");
  await expect(page.getByTestId("question-mode")).toHaveCount(0);
  await expect(page.getByTestId("question-crop")).toHaveCount(0);
  await page.getByTestId("see-on-page").click();
  await expect(page.getByTestId("see-on-page-dialog").getByTestId("marked-page-13")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("see-on-page-dialog")).toHaveCount(0);
  await page.getByTestId("answer-text").first().fill("Brushes, rollers and spray equipment are cleaned straight after use with the right solvent, dried and stored hanging so the bristles keep their shape. ".repeat(4).trim());
  await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  await expect(page.getByTestId("word-count")).toHaveText(/^\d+ words$/);
  await shot(page, "pdf-wizard-text-question");
  // Q3: the fixed rows (tool names) as row titles on a grid; cards on a phone; every cell is required
  await page.goto(`${base}?step=q-1.3`);
  await expect(page.getByTestId("answer-table")).toHaveAttribute("data-rows", "22");
  const grid = page.locator(GRID);
  await expect(grid.locator("tbody tr").first().locator("th")).toHaveText("Brushware and accessories");
  await grid.getByTestId("table-cell").nth(0).fill("Natural or synthetic bristles; flat, sash and fitch shapes.");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("table-card").first()).toContainText("Brushware and accessories");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  await page.goto(`${base}?step=review`);
  await expect(page.getByTestId("review-missing")).toContainText("Task 1 · Q3: 65 empty cells in the table.");
  await expect(page.getByTestId("review-missing")).toContainText("Sign once below: your signature covers every declaration listed.");
  await expect(page.getByTestId("submit")).toBeDisabled();
  await page.getByTestId("missing-item").filter({ hasText: "Task 1 · Q2 is not answered yet." }).first().click();
  await expect(page).toHaveURL(/step=q-1\.2/);
  // answer everything as the rules ask
  for (const key of CPC_KEYS) {
    await page.goto(`${base}?step=q-${key}`);
    await expect(page.getByTestId("step-question")).toHaveAttribute("data-question-key", key);
    await answerStep(page, `Answer to ${key}`);
    await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  }
  // SIGN-ONCE (owner 2026-12-02): a task declaration step only shows the wording; one signature on the review page covers every declaration
  await page.goto(`${base}?step=decl-1-19`);
  await expect(page.getByTestId("declaration-signed-at-submit")).toContainText("once, with all the others", { timeout: 30_000 });
  await expect(page.getByTestId("step-declaration").getByTestId("signature-pad")).toHaveCount(0);
  await shot(page, "pdf-wizard-declaration");
  await page.goto(`${base}?step=review`);
  await expect(page.getByTestId("sign-once-statements")).toBeVisible({ timeout: 30_000 });
  await signHere(page, page.getByTestId("sign-once"));
  await expect(page.getByTestId("sign-once").getByTestId("signed")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("review-ready")).toBeVisible({ timeout: 10_000 });
  await shot(page, "pdf-wizard-review-ready");
  // ASM-PROGRESS-BAR: both tasks finished (✓), the bar full on the last step
  for (const task of ["1", "2"]) await expect(page.locator(`[data-testid=progress-label][data-task="${task}"]`)).toHaveAttribute("data-state", "done");
  await expect(page.getByTestId("progress-label").first()).toContainText("✓ Task 1");
  expect(await page.getByTestId("progress-fill").evaluate((el) => (el as HTMLElement).style.width)).toBe("100%");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, "progress-student-review-done.png") });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  expect(sql(`select a.state || ':' || (a.declaration->>'text' like '%I have read and understood%' and a.declaration->>'text' like '%I declare that the answers I have provided are my own work.%')::text || ':' || (select string_agg(slot, ',' order by slot) from public.asm_pdf_signatures s where s.attempt_id = a.id)
    || ':' || (select count(*) from public.asm_attempt_snapshots s where s.attempt_id = a.id and s.signatures ?& array['decl:1', 'decl:2', 'pack']) from public.asm_attempts a where a.assignment_id = '${cpcAssignment}'`)).toBe("submitted:true:decl:1,decl:2,pack:1");
  expect(sql(`select (extract(epoch from max(signed_at) - min(signed_at)) < 30)::text from public.asm_pdf_signatures s join public.asm_attempts a on a.id = s.attempt_id where a.assignment_id = '${cpcAssignment}'`)).toBe("true"); // one signing moment (SIGN-ONCE)
});

test("PDF-WORKBOOK CPCCPD2012 marking on the workbook: the trainer marks, returns attempt 1; attempt 2 starts from the answers; Competent; the final PDF is stored with the snapshot hash; the student acknowledges", async ({ page }) => {
  test.skip(!CPC_PDF || !cpcAssignment, "needs the CPCCPD2012 submission above");
  test.setTimeout(600_000);
  const attempt1 = sql(`select id from public.asm_attempts where assignment_id = '${cpcAssignment}' and attempt_no = 1`);
  await signInStaff(page, trainer.email, `/staff/assessments/attempts/${attempt1}`);
  await expect(page.getByTestId("pdf-marking")).toBeVisible({ timeout: 30_000 });
  // the Questions view (ASM-QUESTION-TEXT): the question as the student saw it, their answer, large Yes / No, Next unmarked
  await expect(page.getByTestId("question-marker")).toHaveAttribute("data-key", "1.1", { timeout: 30_000 });
  await expect(page.getByTestId("question-marker").getByTestId("question-text")).toContainText("Outline the safety requirements", { timeout: 30_000 });
  await expect(page.getByTestId("question-marker").getByTestId("question-mode")).toHaveCount(0);
  await expect(page.getByTestId("student-answer")).toContainText("Answer to 1.1");
  await page.getByTestId("q-mark-S").click();
  await expect(page.getByTestId("q-mark-S")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("q-next-unmarked").click();
  await expect(page.getByTestId("question-marker")).toHaveAttribute("data-key", "1.2");
  await shot(page, "pdf-marking-questions");
  // ASM-PROGRESS-BAR: the marking header shows the same bar: one tick per task, the current task in orange
  await expect(page.getByTestId("marking-progress").getByTestId("progress-tick")).toHaveCount(2);
  await expect(page.getByTestId("marking-progress").locator('[data-testid=progress-label][data-task="1"]')).toHaveAttribute("data-state", "current");
  if (process.env.E2E_SHOTS_DIR) {
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, "progress-marking-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, "progress-marking-phone.png") });
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  for (const key of CPC_KEYS) await markQuestion(page, key, key === "2.3" ? "NYS" : "S", key === "2.3" ? "Add the safe method of use for each tool." : undefined);
  await expect(page.locator("[data-testid=marking-question][data-key='2.3']").getByTestId("mark-comment")).toHaveText("Add the safe method of use for each tool.");
  await page.getByTestId("marking-view-pages").click();
  await expect(page.locator("[data-pdf-page='13'] canvas")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("task-auto").nth(0)).toHaveText("Satisfactory");
  await expect(page.getByTestId("task-auto").nth(1)).toHaveText("Not satisfactory");
  await page.getByTestId("task-feedback").nth(1).fill("Q3 needs the safe methods of use.");
  await page.getByTestId("overall-NYS").click();
  await page.getByTestId("overall-feedback").fill("Nearly there: complete the safe methods in Task 2 Q3.");
  await chooseDraw(page.getByTestId("signoff"));
  await drawSignature(page, page.getByTestId("signoff"));
  await page.getByTestId("signoff-sign").click();
  await expect(page.getByTestId("signoff-done")).toBeVisible({ timeout: 10_000 });
  // the release waits for the Evidence Outcome rows (clicked on the marking checklists, pages 17 and 43)
  await expect(page.getByTestId("marking-missing")).toContainText('Marking checklist, page 17: "Submitted written answers covering all the questions." has no Yes / No.');
  await expect(page.getByTestId("decide")).toBeDisabled();
  await tickEvidence(page, "yes");
  await expect(page.getByTestId("marking-missing")).toHaveCount(0);
  await expect(page.getByTestId("marking-saved")).toContainText("Saved", { timeout: 10_000 });
  await page.locator("[data-testid=marking-question][data-key='2.3'] button").first().click();
  await expect(page.locator("[data-pdf-page='38'] canvas")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await shot(page, "pdf-marking");
  // ASM-DATES: the marking date: today by default, only from the student's attempt date up to today, stored with the release
  const melbToday = sql("select (now() at time zone public.institution_tz())::date");
  await expect(page.getByTestId("marking-date")).toHaveValue(melbToday);
  await expect(page.getByTestId("marking-date")).toHaveAttribute("min", sql(`select (submitted_at at time zone public.institution_tz())::date from public.asm_attempts where id = '${attempt1}'`));
  await expect(page.getByTestId("marking-date")).toHaveAttribute("max", melbToday);
  await page.getByTestId("decide").click();
  await expect(page.getByTestId("decided")).toContainText("Returned for resubmission", { timeout: 20_000 });
  expect(sql(`select marked_on from public.asm_attempts where id = '${attempt1}'`)).toBe(melbToday);
  expect(sql(`select string_agg(attempt_no || ':' || state || ':' || coalesce(outcome, '-'), ',' order by attempt_no) from public.asm_attempts where assignment_id = '${cpcAssignment}'`)).toBe("1:returned:NYS,2:draft:-");
  expect(sql(`select string_agg(r.task_id || ':' || r.outcome, ',' order by r.task_id) from public.asm_task_results r join public.asm_attempts a on a.id = r.attempt_id where a.assignment_id = '${cpcAssignment}' and a.attempt_no = 1`)).toBe("1:S,2:NYS");

  // attempt 2: the answers of attempt 1 filled in, the trainer's marks beside the questions
  const base = `/agency/assessments/${cpcAssignment}`;
  await signInStaff(page, student.email, base);
  await expect(page.getByTestId("resubmission")).toContainText("Attempt 2", { timeout: 30_000 });
  await page.goto(`${base}?step=q-2.3`);
  await expect(page.getByTestId("previous-mark")).toContainText("Not yet satisfactory in attempt 1: Add the safe method of use for each tool.");
  await expect(page.locator(GRID).getByTestId("table-cell").first()).toHaveValue("Answer to 2.3");
  await page.locator(GRID).getByTestId("table-cell").nth(4).fill("Hold the scraper flat and push away from the body.");
  await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  await shot(page, "pdf-attempt-2");
  // SIGN-ONCE: attempt 2 is signed again once, on the review page (the saved signature, one tap)
  await page.goto(`${base}?step=review`);
  await signHere(page, page.getByTestId("sign-once"));
  await expect(page.getByTestId("sign-once").getByTestId("signed")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("review-ready")).toBeVisible({ timeout: 10_000 });
  // AUTOSAVE: submit waits for the save; while it fails nothing is submitted and the student is told why
  await failDraftSave(page, 500, { code: "57014", message: "canceling statement due to statement timeout" });
  await page.getByTestId("wizard-back").click();
  await page.getByTestId("rating-row").first().locator("label").first().click();
  await expect(page.getByTestId("autosave")).toHaveText("Not saved, retrying…", { timeout: 10_000 });
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("submit").click();
  await expect(page.getByRole("alert").filter({ hasText: "Your latest answers are not saved yet (retrying). Submit once they show as saved." })).toBeVisible({ timeout: 10_000 });
  expect(sql(`select state from public.asm_attempts where assignment_id = '${cpcAssignment}' and attempt_no = 2`)).toBe("draft");
  await page.unroute(STUDENT_RPC);
  await expect(page.getByTestId("autosave")).toContainText("Saved", { timeout: 40_000 });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });

  // the trainer marks attempt 2 Competent and releases it: the final PDF is stored with the snapshot hash
  const attempt2 = sql(`select id from public.asm_attempts where assignment_id = '${cpcAssignment}' and attempt_no = 2`);
  await signInStaff(page, trainer.email, `/staff/assessments/attempts/${attempt2}`);
  await expect(page.getByTestId("pdf-marking")).toBeVisible({ timeout: 30_000 });
  // ASM-RESUBMISSION-CARRY: the 13 questions Satisfactory in attempt 1 are carried and locked; only 2.3 (Not Satisfactory) is marked
  await expect(page.locator("[data-testid=marking-question] [data-carried=true]")).toHaveCount(13, { timeout: 30_000 });
  for (const key of CPC_KEYS) {
    if (await page.locator(`[data-testid=marking-question][data-key='${key}'] [data-carried=true]`).count()) continue;
    await markQuestion(page, key, "S");
  }
  await expect(page.locator("[data-testid=marking-question][data-key='2.3']").getByTestId("mark-status")).toHaveAttribute("data-outcome", "S");
  await expect(page.getByTestId("marking-missing")).toContainText("page 43");
  await page.getByTestId("marking-view-pages").click();
  await tickEvidence(page, "yes");
  await expect(page.getByTestId("marking-missing")).toHaveCount(0);
  await page.getByTestId("overall-S").click();
  await page.getByTestId("overall-feedback").fill("Competent: all tasks satisfactory.");
  await page.getByTestId("signoff-sign").click();
  await expect(page.getByTestId("signoff-done")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("decide").click();
  await expect(page.getByTestId("stored-final")).toContainText("Sign-off copy", { timeout: 60_000 });
  // the summary sheet's final result for this unit, attempt 2's column, shows Competent (the release decision)
  const finalYes = sql(`select f->>'id' from public.asm_attempts a join public.asm_versions v on v.id = a.version_id cross join lateral jsonb_array_elements(v.template->'fields') f
    where a.id = '${attempt2}' and f->>'kind' = 'yes_no' and f->>'label' ilike '%final%' and f->>'option' = 'yes' and (f->>'attempt')::int = 2`);
  const finalNo = sql(`select f->>'id' from public.asm_attempts a join public.asm_versions v on v.id = a.version_id cross join lateral jsonb_array_elements(v.template->'fields') f
    where a.id = '${attempt2}' and f->>'kind' = 'yes_no' and f->>'label' ilike '%final%' and f->>'option' = 'no' and (f->>'attempt')::int = 2`);
  expect(finalYes).toMatch(/\S/);
  await expect(page.locator(`[data-testid=trainer-field][data-field="${finalYes}"]`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(`[data-testid=trainer-field][data-field="${finalNo}"]`)).toHaveAttribute("aria-pressed", "false");
  // the unit outcome: recorded and signed by the assessor (Not Yet Competent, then Competent supersedes it), never automatic
  const unitPanel = page.getByTestId("unit-outcome");
  const studentOf2 = sql(`select student_id from public.asm_attempts where id = '${attempt2}'`);
  for (const [label, code] of [["Not Yet Competent", "NYC"], ["Competent", "C"]] as const) {
    await unitPanel.getByTestId("unit-outcome-open").click();
    await unitPanel.getByRole("button", { name: label, exact: true }).click();
    await expect(unitPanel.getByTestId("unit-outcome-record")).toBeDisabled();
    await unitPanel.getByRole("checkbox").check();
    await unitPanel.getByTestId("unit-outcome-record").click();
    await expect(unitPanel.getByTestId("unit-outcome-msg")).toHaveText(`Unit outcome recorded: ${label}.`, { timeout: 15_000 });
    expect(sql(`select outcome || '/' || signed_role from public.asm_unit_outcomes where student_id = '${studentOf2}' order by signed_at desc, id desc limit 1`)).toBe(`${code}/trainer`);
  }
  expect(sql(`select count(*) from public.asm_unit_outcomes where student_id = '${studentOf2}'`)).toBe("2");
  // attempt 1 keeps its own answers, marks and checklists: opened from attempt 2's history, read-only
  await page.getByTestId("earlier-attempts").getByRole("link", { name: "Attempt 1" }).click();
  await expect(page.getByTestId("decided")).toContainText("Returned for resubmission", { timeout: 30_000 });
  await expect(page.locator("[data-testid=marking-question][data-key='2.3']").getByTestId("mark-status")).toHaveAttribute("data-outcome", "NYS");
  expect(sql(`select (select count(*) from jsonb_object_keys(assessor_responses->'pdfChoice')) from public.asm_attempts where id = '${attempt1}'`)).toBe("13");
  expect(sql(`select (o.snapshot_hash = s.hash)::text || ':' || (o.path = a.id || '/final-' || o.pdf_sha256 || '.pdf')::text from public.asm_attempt_outputs o join public.asm_attempt_snapshots s on s.attempt_id = o.attempt_id join public.asm_attempts a on a.id = o.attempt_id where o.attempt_id = '${attempt2}' and o.kind = 'final'`)).toBe("true:true");
  const outPath = sql(`select path from public.asm_attempt_outputs where attempt_id = '${attempt2}' and kind = 'final'`);
  const { data } = await serviceClient().storage.from("assessment-output").download(outPath);
  const bytes = Buffer.from(await data!.arrayBuffer());
  const { createHash } = await import("node:crypto");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sql(`select pdf_sha256 from public.asm_attempt_outputs where attempt_id = '${attempt2}' and kind = 'final'`));
  if (process.env.E2E_SHOTS_DIR) writeFileSync(`${process.env.E2E_SHOTS_DIR}/cpc-final.pdf`, bytes);

  // ASM-RESULT-NOTICE (owner 2026-12-02): the student reads the result and signs nothing after marking; the result notice says when it
  // was sent or that it follows office use; the sign-off copy stays the only stored output (no acknowledged copy)
  await signInStaff(page, student.email, base);
  // ASM-OFFICE-USE: until an Admin's office use the result shows as being finalised, not the outcome
  await expect(page.getByTestId("result-finalising")).toHaveText("Result being finalised", { timeout: 30_000 });
  await expect(page.getByTestId("overall-outcome")).toHaveCount(0);
  await expect(page.getByTestId("acknowledge-sign")).toHaveCount(0);
  expect(sql(`select count(*) from public.asm_attempt_signatures where attempt_id = '${attempt2}' and kind = 'student_acknowledgement'`)).toBe("0");
  expect(sql(`select string_agg(kind, ',' order by kind) from public.asm_attempt_outputs where attempt_id = '${attempt2}'`)).toBe("final");
  await page.getByTestId("show-workbook").click();
  await expect(page.getByTestId("stamped-workbook").locator("[data-pdf-page='48']")).toBeAttached({ timeout: 60_000 });
  await shot(page, "pdf-results");
  // the student opens attempt 1's own result and workbook from the attempt list
  await page.getByRole("link", { name: "Attempt 1" }).click();
  await expect(page.getByTestId("overall-outcome")).toHaveText("Not Yet Competent", { timeout: 30_000 });
  await page.getByTestId("show-workbook").click();
  await expect(page.getByTestId("stamped-workbook").locator("[data-pdf-page='17']")).toBeAttached({ timeout: 60_000 });

  // MULTI-TENANT: an Admin does the office use through the screen; only then is the result final for the student, with its own stored copy
  sql(`set session_replication_role = replica; update public.cms_course_units set slit_hours = coalesce(slit_hours, 20), field_of_education_code = coalesce(field_of_education_code, '040301'), vet_flag = coalesce(vet_flag, true) where id = (select unit_id from public.asm_office_use where student_id = '${studentOf2}' and status = 'awaiting')`); // as onboarding the unit asks for
  sql(`insert into public.locations(name, address, tenant_id) select 'Made-up campus', '12 Hunter Street, Newcastle NSW 2300', '${rtoOf()}' where not exists (select 1 from public.locations where tenant_id = '${rtoOf()}' and is_active)`);
  const office = await createAdmin("office-use"); await signInStaff(page, office.email, "/admin/assessments?tab=office-use");
  await page.getByTestId("office-use-q").fill(student.email); await page.getByTestId("office-use-row").first().getByTestId("office-use-open").click({ timeout: 30_000 });
  const box = page.getByTestId("office-use-dialog"); await expect(page.getByTestId("office-use-submit")).toBeDisabled();
  await box.getByTestId("office-initials").fill("EA"); await box.getByTestId("office-in-person").check(); await chooseDraw(box); await drawSignature(page, box);
  const place = box.getByTestId("office-unit-location"); if (await place.count() && !(await place.inputValue())) await place.selectOption({ index: 1 });
  await expect(page.getByTestId("office-use-submit")).toBeEnabled({ timeout: 10_000 }); await shot(page, "office-use"); await page.getByTestId("office-use-submit").click();
  await expect.poll(() => sql(`select string_agg(status, ',') from public.asm_office_use where student_id = '${studentOf2}' and status <> 'superseded'`), { timeout: 30_000 }).toBe("done");
  await expect.poll(() => sql(`select string_agg(kind, ',' order by kind) from public.asm_attempt_outputs where attempt_id = '${attempt2}'`), { timeout: 90_000 }).toBe("final,office_use");
  expect(sql(`select pdf_sha256 from public.asm_attempt_outputs where attempt_id = '${attempt2}' and kind = 'final'`)).toBe(createHash("sha256").update(bytes).digest("hex"));
  await signInStaff(page, student.email, base); await expect(page.getByTestId("overall-outcome")).toHaveText("Competent", { timeout: 30_000 }); await expect(page.getByTestId("result-finalising")).toHaveCount(0);
});

// ASM-THREE-ATTEMPTS (owner 2026-11-30): CPCCPD2012 (course CPC30620) assigned to a unit batch whose trainer is a non-aXcelerate staff member with
// the trainer role; three Not Yet Satisfactory attempts end the attempts (no attempt 4 without an administrator's audited override); a
// Satisfactory on attempt 2 closes it; late work is accepted after the due date until "Late until" and refused after it.
async function cpcSubmit(page: Page, email: string, base: string, attemptNo: number, prefilled = false, late = false): Promise<void> {
  await signInStaff(page, email, base);
  await expect(page.getByTestId("pdf-wizard")).toBeVisible({ timeout: 30_000 });
  if (prefilled) await expect(page.getByTestId("reset-note")).toBeVisible({ timeout: 30_000 }); // a Keep reset carries the latest answers into attempt 1
  else if (attemptNo === 1) {
    for (const key of CPC_KEYS) {
      await page.goto(`${base}?step=q-${key}`);
      await expect(page.getByTestId("step-question")).toHaveAttribute("data-question-key", key, { timeout: 30_000 });
      await answerStep(page, `Answer to ${key}`);
      await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
    }
  } else {
    await expect(page.getByTestId("resubmission")).toContainText(`Attempt ${attemptNo}`, { timeout: 30_000 });
    // ASM-RESUBMISSION-CARRY: Satisfactory before = locked and read-only; the Not Satisfactory question (2.3) is editable with the trainer's comment
    await page.goto(`${base}?step=q-1.1`);
    await expect(page.getByTestId("locked-question")).toContainText("Satisfactory in attempt", { timeout: 30_000 });
    await expect(page.getByTestId("answer-locked").locator("textarea, input").first()).toBeDisabled();
    if (attemptNo === 2) await shot(page, "resubmission-locked-question");
    await page.goto(`${base}?step=q-2.3`);
    await expect(page.getByTestId("previous-mark")).toContainText("Not yet satisfactory", { timeout: 30_000 });
    await expect(page.getByTestId("locked-question")).toHaveCount(0);
    await answerStep(page, `Attempt ${attemptNo} answer to 2.3`);
    await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  }
  // SIGN-ONCE (owner 2026-12-02): one signature on the review & submit page covers every declaration (drawn the first time, then one tap)
  await page.goto(`${base}?step=review`);
  await signHere(page, page.getByTestId("sign-once"));
  await expect(page.getByTestId("sign-once").getByTestId("signed")).toBeVisible({ timeout: 10_000 });
  // MULTI-TENANT (2026-12-31): after "Late until" the button is off and says why, instead of refusing once it is pressed
  if (late) { await expect(page.getByTestId("submit")).toBeDisabled(); return; }
  await expect(page.getByTestId("review-ready")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("submit").click();
}
/** The trainer opens the attempt from Pending marking on /staff/assessments, marks every question (2.3 NYS on an NYS decision), signs and releases. */
async function cpcMark(page: Page, email: string, studentName: string, attemptNo: number, outcome: "S" | "NYS", checks = false, carried = 0): Promise<void> {
  await signInStaff(page, email, "/staff/assessments");
  const row = page.locator("li").filter({ hasText: studentName }).filter({ hasText: `attempt ${attemptNo}` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByRole("button", { name: "Mark", exact: true }).click();
  await expect(page.getByTestId("pdf-marking")).toBeVisible({ timeout: 30_000 });
  // ASM-RESUBMISSION-CARRY: the questions Satisfactory in the previous attempt of the round are carried, marked and locked
  await expect(page.locator("[data-testid=mark-status][data-carried=true]")).toHaveCount(carried, { timeout: 30_000 });
  if (carried) {
    await page.locator("[data-testid=marking-question][data-key='1.1'] button").first().click();
    await expect(page.getByTestId("carried-mark")).toContainText("Satisfactory in attempt");
    await expect(page.getByTestId("q-mark-NYS")).toBeDisabled();
    await expect(page.getByTestId("q-left")).toContainText(`${14 - carried} to mark, ${carried} carried`);
    if (checks) await shot(page, "resubmission-carried-mark");
  }
  for (const key of CPC_KEYS) {
    if (await page.locator(`[data-testid=marking-question][data-key='${key}'] [data-carried=true]`).count()) continue;
    await markQuestion(page, key, outcome === "NYS" && key === "2.3" ? "NYS" : "S", outcome === "NYS" && key === "2.3" ? `Attempt ${attemptNo}: add the safe method of use.` : undefined);
  }
  await expect(page.getByTestId("q-left")).toContainText("All questions marked");
  // ASM-MARKING-CONSISTENCY: the marking checklist is answered in the side panel (progress 0/13 -> 13/13)
  const card = page.getByTestId("checklist-card");
  await expect(card.getByTestId("checklist-progress")).toHaveText(/Marking checklist \d+\/13/);
  if (checks) {
    await expect(card.getByTestId("checklist-progress")).toHaveText("Marking checklist 0/13");
    // a "Before the result can be released" item goes to its checklist row
    const item = page.getByTestId("missing-item").filter({ hasText: "Marking checklist, page 17" }).first();
    const group = (await item.getAttribute("data-group")) ?? "";
    await item.click({ timeout: 10_000 });
    await expect(card.locator(`[data-testid=checklist-row][data-group="${group}"]`)).toBeInViewport({ timeout: 10_000 });
    await shot(page, "checklist-card");
  }
  if (carried) {
    await expect(card.getByTestId("checklist-suggested").first()).toBeVisible();
    await card.getByTestId("checklist-confirm-all").click();
    await expect(card.getByTestId("checklist-suggested")).toHaveCount(0);
  }
  for (const r of await card.getByTestId("checklist-row").all()) if ((await r.getAttribute("data-answer")) !== "yes") await r.getByTestId("checklist-yes").click();
  await expect(card.getByTestId("checklist-progress")).toHaveText("Marking checklist 13/13");
  await expect(page.getByTestId("marking-missing")).toHaveCount(0);
  // the overall result follows the marks: the contradicting button is disabled, with the reason
  if (outcome === "NYS") {
    await expect(page.getByTestId("overall-S")).toBeDisabled();
    await expect(page.getByTestId("overall-reason")).toContainText("is Not Satisfactory");
  } else {
    await expect(page.getByTestId("overall-NYS")).toBeDisabled();
    if (checks) {
      const plagiarism = card.getByTestId("checklist-row").filter({ hasText: "free from plagiarism" }).first();
      await expect(plagiarism.getByTestId("checklist-affects")).toBeVisible();
      await plagiarism.getByTestId("checklist-no").click();
      await expect(page.getByTestId("overall-S")).toBeDisabled();
      await expect(page.getByTestId("overall-NYS")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("overall-reason")).toContainText("free from plagiarism");
      await shot(page, "overall-follows-checklist");
      await plagiarism.getByTestId("checklist-yes").click();
      await expect(page.getByTestId("overall-NYS")).toBeDisabled();
      // a record-only row answered No does not change the result
      const timeframe = card.getByTestId("checklist-row").filter({ hasText: "agreed timeframe" }).first();
      await expect(timeframe.getByTestId("checklist-affects")).toHaveCount(0);
      await timeframe.getByTestId("checklist-no").click();
      await expect(page.getByTestId("overall-S")).toBeEnabled();
      await timeframe.getByTestId("checklist-yes").click();
    }
  }
  await page.getByTestId("marking-view-pages").click();
  if (outcome === "NYS") await page.getByTestId("task-feedback").nth(1).fill("Q3 needs the safe methods of use.");
  await page.getByTestId(`overall-${outcome}`).click();
  await page.getByTestId("overall-feedback").fill(`Attempt ${attemptNo}: ${outcome}`);
  await chooseDraw(page.getByTestId("signoff"));
  await chooseDraw(page.getByTestId("signoff"));
  if (await page.getByTestId("signoff").getByTestId("signature-pad").count()) await drawSignature(page, page.getByTestId("signoff"));
  await page.getByTestId("signoff-sign").click();
  await expect(page.getByTestId("signoff-done")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("decide").click();
}

/**
 * A painting course of the test's own with CPCCPD2012 (its AVETMISS values set, so an allocation makes the unit enrolment) and an
 * intake. ASM-QUAL-ASSIGN: publishing an assessment assigns it to every student of the course, so the tests never use the lab's
 * CPC30620 (other students, manual lab data). The workbook check compares the unit code only.
 */
function cpcCourseOfItsOwn(tag: string): { course: string; unit: string; intake: string } {
  const course = `course-zzcpc-${tag}-${RUN}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', 'zzcpc-${tag}-${RUN}', 'ZZP${tag.slice(0, 2).toUpperCase()}${RUN.slice(-4).toUpperCase()}', 'ZZ Painting and Decorating ${tag} ${RUN}', 'Draft', 'Face to Face', '0403', '332211', 'Certificate III')`);
  const unit = sql(`insert into public.cms_course_units(id, course_id, code, name, field_of_education_code, vet_flag, nominal_hours, slit_hours, theory_hours, practical_hours, assessment_hours)
    values ('unit-zzcpc-${tag}-${RUN}', '${course}', 'CPCCPD2012', 'Use painting and decorating tools and equipment', '040325', true, 80, 80, 32, 32, 16) returning id`).split("\n")[0];
  sql(`insert into public.course_fee_items(course_id, item_type, label, amount_cents, included_in_total, refundable) values ('${course}', 'tuition', 'Tuition', 100000, true, false)`); // a course needs its tuition fee before it is published
  const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${course}', date '2026-01-05', date '${UNIT_END}', 'ZZ CPC ${tag} ${RUN}') returning id`).split("\n")[0];
  sql(`insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${intake}', '${unit}', date '2026-01-05', date '${UNIT_END}')`);
  sql(`update public.cms_courses set status = 'Published' where id = '${course}'`);
  return { course, unit, intake };
}

/** The admin creates the CPCCPD2012 assessment from the unit, reads the workbook on the PDF template tab, saves and publishes it. */
async function publishCpc(page: Page, course: string, unit: string): Promise<{ url: string; id: string }> {
  const made = await createFromUnit(page, course, unit);
  await page.goto(`${made.url}?tab=pdf`);
  await page.getByTestId("pdf-template-file").setInputFiles(CPC_PDF!);
  await expect(page.getByTestId("pdf-template-summary")).toContainText("14 questions", { timeout: 90_000 });
  await expect(page.getByTestId("unit-mismatch")).toHaveCount(0); // the workbook names CPCCPD2012, the unit chosen
  await expect(page.getByTestId("pdf-template-save")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("pdf-template-save").click();
  await expect(page.getByTestId("pdf-template-summary")).not.toContainText("Not saved", { timeout: 30_000 });
  await page.getByTestId("publish-version").click();
  await page.getByRole("button", { name: "Publish", exact: true }).last().click();
  await expect(page.getByTestId("status-badge")).toHaveText("Published", { timeout: 15_000 });
  return made;
}

test("ASM-THREE-ATTEMPTS CPCCPD2012 on a unit batch: trainer-role staff marks; three NYS end the attempts; S on attempt 2 closes; late work until Late until", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(1_800_000);
  const step = (name: string) => console.log(`[ASM-THREE-ATTEMPTS] ${name}`);
  // fixtures (lab only): a painting course of its own with CPCCPD2012 and an intake; Gourav Gupta, staff with the trainer role (granted as on hosted, no aXcelerate link)
  const { course: cpcCourse, unit: cpcUnit, intake: cpcIntake } = cpcCourseOfItsOwn("three");
  const g = person("asm-gourav");
  const gAuth = await createAuthUser(g.email);
  const gourav = sql(`alter table hr.staff_profiles disable trigger staff_status_guard;
    insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, phone_e164, status) values ('${gAuth}', 'Gourav', 'Gupta', '${g.email}', '${g.phone}', 'active') returning id;
    alter table hr.staff_profiles enable trigger staff_status_guard;`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l)) ?? "";
  const adminClient = await signedInClient(admin.email);
  // the "(no trainer role)" label in the assessor picker comes from staff_list
  const listed = async () => ((await adminClient.rpc("asm_admin", { p_action: "staff_list", p_data: {} })).data as { id: string; isTrainer: boolean }[]).find((s) => s.id === gourav)?.isTrainer;
  expect(await listed()).toBe(false);
  sql(`insert into hr.staff_roles(profile_id, role, granted_by) values ('${gourav}', 'trainer', '${gAuth}')`);
  expect(await listed()).toBe(true);
  const students = [] as { email: string; student: string; name: string; enrolment: string }[];
  for (const n of [1, 2, 3]) {
    const s = await createStudentLogin(`asm-zz-${n}`);
    sql(`update public.enrollment_students set full_name = 'ZZ Test Student ${n}' where id = '${s.student}'`);
    enrol(cpcIntake, s.student);
    students.push({ email: s.email, student: s.student, name: `ZZ Test Student ${n}`, enrolment: sql(`select id from public.intake_enrolments where intake_id = '${cpcIntake}' and student_id = '${s.student}'`) });
  }

  step("1 unit batch through batch_create / batch_allocate (RTO Manager), Gourav as trainer");
  const today = sql("select (now() at time zone public.institution_tz())::date");
  const created = await adminClient.rpc("batch_create", { p_unit: cpcUnit, p_type: "catchup", p_start: sql(`select date '${today}' - 1`), p_end: sql(`select date '${today}' + 30`), p_trainer: gourav, p_name: `ZZ Test Batch – CPCCPD2012 ${RUN}` });
  expect(created.error?.message ?? "").toBe("");
  const unitBatch = (created.data as { id: string }).id;
  for (const s of students) { const r = await adminClient.rpc("batch_allocate", { p_enrolment: s.enrolment, p_batch: unitBatch, p_reason: "ZZ e2e" }); expect(r.error?.message ?? "").toBe(""); }
  expect(sql(`select (select trainer_id from public.intake_batch_units where id = '${unitBatch}') = '${gourav}' and (select count(*) from public.batch_allocations where batch_id = '${unitBatch}' and allocation_status = 'active') = 3`)).toBe("t");
  // UNIT-ENROLMENT-FROM-ALLOCATION: each allocation made the student's unit enrolment on the batch's dates (their own unit dates)
  expect(sql(`select count(*) from public.lms_unit_students where unit_id = '${cpcUnit}' and assigned_start_date = date '${today}' - 1 and assigned_end_date = date '${today}' + 30`)).toBe("3");

  step("2 publish the workbook on CPCCPD2012: each student gets it from their Qualification on their own unit dates (ASM-QUAL-ASSIGN)");
  await signInAsAdmin(page, admin.email);
  const { url, id: assessmentId } = await publishCpc(page, cpcCourse, cpcUnit);
  await expect.poll(() => sql(`select count(*) from public.asm_assignments where assessment_id = '${assessmentId}' and from_qualification and status <> 'cancelled'`), { timeout: 15_000 }).toBe("3");
  // opens on the unit's first day, due on its last day at 23:59, late until = due (0 grace days by default; not the old batch rule's + 7 days) (ASM-DATES-PLACEMENT: placed on the unit batch, so the source is the placement; same dates)
  expect(sql(`select string_agg(distinct dates_source || ':' || (available_from = (date '${today}' - 1)::timestamp at time zone public.institution_tz())::text || ':' || (due_at = (date '${today}' + 31)::timestamp at time zone public.institution_tz() - interval '1 minute')::text || ':' || (late_until = due_at)::text || ':' || (unit_batch_id is null)::text, ',') from public.asm_assignments where assessment_id = '${assessmentId}'`)).toBe("placement:true:true:true:true");
  // the Assignments tab: one row per student, their own unit dates, Gourav as the assessor (the trainer of their class for the unit)
  await page.goto(`${url}?tab=assignments`);
  for (const s of students) {
    const r = page.locator(`[data-testid=qual-row][data-student="${s.student}"]`);
    await expect(r.getByTestId("qual-source")).toContainText("Batch week (placement)", { timeout: 15_000 });
    await expect(r).toContainText("Gourav Gupta");
  }
  const assignmentOf = (studentId: string) => assignmentFor(assessmentId, studentId);
  const [s1, s2, s3] = students;
  const [a1, a2, a3] = students.map((s) => assignmentOf(s.student));
  const [base1, base2, base3] = [a1, a2, a3].map((a) => `/agency/assessments/${a}`);
  const attempts = (studentId: string) => sql(`select string_agg(attempt_no || ':' || state || ':' || coalesce(outcome, '-'), ',' order by attempt_no) from public.asm_attempts where assignment_id = '${assignmentOf(studentId)}' and student_id = '${studentId}'`);

  step("3 student 1 sees it, answers save, submits attempt 1");
  await signInStaff(page, s1.email, "/agency/assessments");
  await expect(page.getByText("CPCCPD2012").first()).toBeVisible({ timeout: 30_000 });
  await cpcSubmit(page, s1.email, base1, 1);
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  expect(attempts(s1.student)).toBe("1:submitted:-");

  step("4-5 Gourav marks attempts 1, 2 and 3 Not Yet Satisfactory from his assessments page");
  for (const n of [1, 2, 3]) {
    if (n > 1) {
      // ASM-RESUBMISSION-CARRY: the database refuses a change to a carried answer, whoever sends it
      const open = sql(`select id from public.asm_attempts where assignment_id = '${a1}' and student_id = '${s1.student}' and attempt_no = ${n}`);
      const resp = JSON.parse(sql(`select responses::text from public.asm_attempts where id = '${open}'`));
      const field = sql(`select f->>'id' from public.asm_versions v cross join lateral jsonb_array_elements(v.template->'fields') f where v.id = (select version_id from public.asm_attempts where id = '${open}') and f->>'role' = 'student' and f->>'questionKey' = '1.1' limit 1`);
      const locked = await (await signedInClient(s1.email)).rpc("asm_student", { p_action: "draft_save", p_data: { attemptId: open, responses: { ...resp, pdf: { ...resp.pdf, [field]: "Changed" } } } });
      expect(locked.error?.message ?? "").toMatch(/Satisfactory in attempt \d+ and is locked/);
      await cpcSubmit(page, s1.email, base1, n); await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
      // while the attempt is open for marking: the carried marks are still attempt 1's (cumulative) and the trainer cannot change them
      expect(sql(`select count(*) || '|' || min(origin_round_no) from public.asm_results where attempt_id = '${open}' and carried_from_attempt_id is not null and criterion_id is null`)).toBe("13|1");
      const changed = await (await signedInClient(g.email)).rpc("asm_trainer", { p_action: "mark_save", p_data: { id: open, results: [{ questionId: "1.1", outcome: "NYS" }] } });
      expect(changed.error?.message ?? "").toMatch(/Satisfactory in attempt 1 and its mark is locked/);
    }
    await cpcMark(page, g.email, s1.name, n, "NYS", n === 1, n > 1 ? 13 : 0);
    await expect.poll(() => sql(`select state from public.asm_attempts where assignment_id = '${a1}' and student_id = '${s1.student}' and attempt_no = ${n}`), { timeout: 30_000 }).toBe(n < 3 ? "returned" : "final");
  }
  expect(attempts(s1.student)).toBe("1:returned:NYS,2:returned:NYS,3:final:NYS");

  step("6a no attempt 4: the student sees the final result; reopen and the old override are refused; the admin resets (Keep) in the drawer");
  await signInStaff(page, s1.email, base1);
  await expect(page.getByTestId("overall-outcome")).toHaveText("Not Yet Competent", { timeout: 30_000 });
  await expect(page.getByTestId("resubmission")).toHaveCount(0);
  const attempt3 = sql(`select id from public.asm_attempts where assignment_id = '${a1}' and student_id = '${s1.student}' and attempt_no = 3`);
  const trainerClient = await signedInClient(g.email);
  const reopen = await trainerClient.rpc("asm_trainer", { p_action: "attempt_reopen", p_data: { id: attempt3 } });
  expect(reopen.error?.message).toMatch(/maximum of 3 attempts/);
  const studentClient = await signedInClient(s1.email);
  const asked = await studentClient.rpc("asm_student", { p_action: "reassessment_request", p_data: { attemptId: attempt3, reason: "ZZ e2e" } });
  expect(asked.error?.message ?? "").toBe("");
  const request = sql(`select id from public.asm_reassessments where attempt_id = '${attempt3}' and state = 'requested'`);
  const plain = await adminClient.rpc("asm_admin", { p_action: "reassessment_decide", p_data: { id: request, approve: true } });
  expect(plain.error?.message).toMatch(/maximum of 3 attempts/);
  // ASM-END-DATE-RESET: the limit override is replaced by the reset
  const over = await adminClient.rpc("asm_admin", { p_action: "reassessment_decide", p_data: { id: request, approve: true, overrideLimit: true } });
  expect(over.error?.message).toMatch(/An administrator can reset the student's attempts/);
  // ASM-QUAL-ASSIGN: the Assignments tab is one row per student (dates, assessor, attempts, Override dates, Reset attempts)
  const openStudentRow = async (s: { student: string; name: string }) => {
    await signOutEverywhere(page);
    await signInAsAdmin(page, admin.email);
    await page.goto(`${url}?tab=assignments`);
    const row = page.locator(`[data-testid=qual-row][data-student="${s.student}"]`);
    await expect(row).toContainText(s.name, { timeout: 20_000 });
    return row;
  };
  let row = await openStudentRow(s1);
  await row.getByTestId("student-reset").click();
  let dlg = page.getByTestId("reset-dialog");
  await expect(dlg.getByTestId("reset-summary")).toContainText("3 attempts on record (3 in the current round, of 3 allowed)", { timeout: 20_000 });
  await expect(page.getByTestId("reset-submit")).toBeDisabled();
  await dlg.getByTestId("reset-mode-keep").check();
  await dlg.getByTestId("reset-reason").fill("Fresh start agreed with the student");
  await shot(page, "reset-dialog-keep");
  await page.getByTestId("reset-submit").click();
  await expect(row.locator("[data-testid=attempt-round][data-round='2']")).toContainText("Attempt 1", { timeout: 20_000 });
  await expect(row.locator("[data-testid=attempt-round][data-round='2']")).toContainText("kept");
  await shot(page, "reset-drawer-rounds");
  expect(attempts(s1.student)).toBe("1:returned:NYS,2:returned:NYS,3:final:NYS,4:draft:-");
  expect(sql(`select mode || '|' || after_attempt_no || '|' || reason from public.asm_attempt_resets where assignment_id = '${a1}' and student_id = '${s1.student}'`)).toBe("keep|3|Fresh start agreed with the student");
  expect(sql(`select count(*) from public.asm_audit_log where action = 'attempt_reset' and target_id = '${a1}' and detail->>'studentId' = '${s1.student}' and detail->>'mode' = 'keep'`)).toBe("1");
  expect(sql(`select state from public.asm_reassessments where id = '${request}'`)).toBe("opened");

  step("6c round 2: numbered 1-3 again; NYS then S; the workbook prints round 2's attempts in its attempt 1 and 2 columns");
  await signInStaff(page, s1.email, base1);
  await expect(page.getByTestId("reset-note")).toContainText("this is attempt 1 of 3", { timeout: 30_000 });
  await cpcSubmit(page, s1.email, base1, 1, true);
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  await cpcMark(page, g.email, s1.name, 1, "NYS", false, 0); // a reset round starts fresh: nothing carried or locked
  await expect.poll(() => attempts(s1.student), { timeout: 30_000 }).toBe("1:returned:NYS,2:returned:NYS,3:final:NYS,4:returned:NYS,5:draft:-");
  await cpcSubmit(page, s1.email, base1, 2);
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  await cpcMark(page, g.email, s1.name, 2, "S", true, 13);
  await expect(page.getByTestId("stored-final")).toContainText("Sign-off copy", { timeout: 60_000 });
  expect(attempts(s1.student)).toBe("1:returned:NYS,2:returned:NYS,3:final:NYS,4:returned:NYS,5:final:S");
  const att5 = sql(`select id from public.asm_attempts where assignment_id = '${a1}' and student_id = '${s1.student}' and attempt_no = 5`);
  const finalField = (n: number, opt: "yes" | "no") => sql(`select f->>'id' from public.asm_attempts a join public.asm_versions v on v.id = a.version_id cross join lateral jsonb_array_elements(v.template->'fields') f
    where a.id = '${att5}' and f->>'kind' = 'yes_no' and f->>'label' ilike '%final%' and f->>'option' = '${opt}' and (f->>'attempt')::int = ${n}`);
  expect(finalField(2, "yes")).toMatch(/\S/);
  await expect(page.locator(`[data-testid=trainer-field][data-field="${finalField(2, "yes")}"]`)).toHaveAttribute("aria-pressed", "true");
  for (const [n, opt] of [[1, "yes"], [3, "yes"], [3, "no"]] as const) {
    const id = finalField(n, opt);
    if (id) await expect(page.locator(`[data-testid=trainer-field][data-field="${id}"]`)).toHaveAttribute("aria-pressed", "false");
  }
  await shot(page, "round2-final-columns");
  expect(sql(`select record->>'attemptNo' from public.asm_attempt_snapshots where attempt_id = '${att5}'`)).toBe("2");

  step("7a late: due date passed, Late until ahead: student 2's attempt 1 is accepted and flagged late");
  sql(`update public.asm_assignments set available_from = now() - interval '2 days', due_at = now() - interval '1 day' where id = '${a2}'`);
  await cpcSubmit(page, s2.email, base2, 1);
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  expect(sql(`select state || ':' || (declaration->>'late') from public.asm_attempts where assignment_id = '${a2}' and student_id = '${s2.student}' and attempt_no = 1`)).toBe("submitted:true");

  step("6b student 2: NYS on attempt 1 with two days left (the resubmission is due on the end date), Satisfactory on attempt 2 closes it");
  sql(`update public.asm_assignments set late_until = now() + interval '2 days' where id = '${a2}'`);
  await cpcMark(page, g.email, s2.name, 1, "NYS");
  await expect.poll(() => attempts(s2.student), { timeout: 30_000 }).toBe("1:returned:NYS,2:draft:-");
  expect(sql(`select (a.due_at = g.late_until)::text from public.asm_attempts a join public.asm_assignments g on g.id = a.assignment_id where a.assignment_id = '${a2}' and a.student_id = '${s2.student}' and a.attempt_no = 2`)).toBe("true");
  await cpcSubmit(page, s2.email, base2, 2);
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  await cpcMark(page, g.email, s2.name, 2, "S", false, 13); // ASM-RESUBMISSION-CARRY: attempt 2 carries the 13 Satisfactory questions of attempt 1
  await expect.poll(() => attempts(s2.student), { timeout: 60_000 }).toBe("1:returned:NYS,2:final:S");
  await signInStaff(page, s2.email, base2);
  await expect(page.getByTestId("overall-outcome")).toHaveText("Competent", { timeout: 30_000 });
  await expect(page.getByTestId("resubmission")).toHaveCount(0);

  step("7b late: after Late until, student 3's submission is refused and nothing is submitted");
  sql(`update public.asm_assignments set available_from = now() - interval '2 days', due_at = now() - interval '1 day', late_until = now() - interval '1 hour' where id = '${a3}'`);
  await cpcSubmit(page, s3.email, base3, 1, false, true);
  await expect(page.getByTestId("late-note")).toContainText("has passed, so this cannot be submitted", { timeout: 20_000 });
  expect(attempts(s3.student)).toBe("1:draft:-");

  step("7c extension: the admin overrides student 3's dates (Override dates, a reason, audited); the submission then goes through");
  row = await openStudentRow(s3);
  await row.getByTestId("qual-override").click();
  const ext = page.getByTestId("qual-override-dialog");
  await ext.getByTestId("qual-override-due").fill(sql(`select to_char((now() + interval '7 days') at time zone public.institution_tz(), 'YYYY-MM-DD"T"HH24:MI')`));
  await expect(page.getByTestId("qual-override-save")).toBeDisabled(); // new dates need a reason
  await ext.getByTestId("qual-override-reason").fill("Medical certificate supplied");
  await shot(page, "extend-dialog");
  await page.getByTestId("qual-override-save").click();
  await expect(page.getByTestId("qual-override-dialog")).toHaveCount(0, { timeout: 15_000 });
  await expect(row.getByTestId("qual-source")).toContainText("Overridden: Medical certificate supplied");
  expect(sql(`select count(*) from public.asm_audit_log where action = 'student_dates_override' and target_id = '${a3}' and detail->>'studentId' = '${s3.student}' and detail->>'reason' = 'Medical certificate supplied' and detail ? 'old'`)).toBe("1");
  expect(sql(`select (late_until < now())::text from public.asm_assignments where id = '${a3}'`)).toBe("true"); // the assignment keeps its dates; the student's own are overridden
  await signInStaff(page, s3.email, `${base3}?step=review`);
  await expect(page.getByTestId("review-ready")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("pdf-results")).toContainText(/receipt/i, { timeout: 20_000 });
  expect(attempts(s3.student)).toBe("1:submitted:-");

  step("6d remove (test student ZZ): after an NYS, Reset > Remove deletes the earlier attempts and opens a blank attempt 1");
  await cpcMark(page, g.email, s3.name, 1, "NYS");
  await expect.poll(() => attempts(s3.student), { timeout: 30_000 }).toBe("1:returned:NYS,2:draft:-");
  row = await openStudentRow(s3);
  await row.getByTestId("student-reset").click();
  dlg = page.getByTestId("reset-dialog");
  await dlg.getByTestId("reset-mode-remove").check({ timeout: 20_000 });
  await expect(dlg).toContainText("Test student: earlier attempts, answers, marks, signatures, receipts and files are deleted permanently");
  await dlg.getByTestId("reset-reason").fill("Test data cleared");
  await expect(page.getByTestId("reset-submit")).toBeDisabled(); // Remove asks for RESET
  await dlg.getByTestId("reset-confirm-word").fill("RESET");
  await shot(page, "reset-dialog-remove");
  await page.getByTestId("reset-submit").click();
  await expect.poll(() => attempts(s3.student), { timeout: 20_000 }).toBe("3:draft:-");
  expect(sql(`select mode || ':' || hard_deleted from public.asm_attempt_resets where assignment_id = '${a3}' and student_id = '${s3.student}'`)).toBe("remove:true");
  await expect(row.getByTestId("attempt-chip")).toHaveCount(1, { timeout: 20_000 });
});

// ASM-EXTENSION-SHOW (owner 2026-12-03): an Admin's override that moves a student's due date past their unit's end date reads as an
// extension: on the Assignments row and the student's profile unit row ("Assessment extended to dd/mm/yyyy", the reason on hover),
// and the student's list shows the new due date
test("ASM-EXTENSION-DISPLAY an override past the unit's end date shows as an extension on the Assignments tab, the profile and the student's list", async ({ page }) => {
  test.skip(!CPC_PDF, "the CPCCPD2012 workbook is not on this machine (set ASM_WORKBOOK_2)");
  test.setTimeout(300_000);
  const { course, unit, intake } = cpcCourseOfItsOwn("ext");
  const s = await createStudentLogin("asm-ext");
  sql(`update public.enrollment_students set full_name = 'ZZ Extension Student' where id = '${s.student}'`);
  enrol(intake, s.student);
  const enrolment = sql(`select id from public.intake_enrolments where intake_id = '${intake}' and student_id = '${s.student}'`);
  const adminClient = await signedInClient(admin.email);
  const today = sql("select (now() at time zone public.institution_tz())::date");
  const made = await adminClient.rpc("batch_create", { p_unit: unit, p_type: "catchup", p_start: sql(`select date '${today}' - 1`), p_end: sql(`select date '${today}' + 30`), p_trainer: trainer.profileId, p_name: `ZZ Extension Batch ${RUN}` });
  expect(made.error?.message ?? "").toBe("");
  const allocated = await adminClient.rpc("batch_allocate", { p_enrolment: enrolment, p_batch: (made.data as { id: string }).id, p_reason: "ZZ e2e" });
  expect(allocated.error?.message ?? "").toBe("");
  const unitEnd = sql(`select to_char(date '${today}' + 30, 'DD/MM/YYYY')`);

  await signInAsAdmin(page, admin.email);
  const { url, id } = await publishCpc(page, course, unit);
  await expect.poll(() => assignmentFor(id, s.student), { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/);
  await page.goto(`${url}?tab=assignments`);
  const row = page.locator(`[data-testid=qual-row][data-student="${s.student}"]`);
  await expect(row.getByTestId("qual-source")).toContainText("Batch week (placement)", { timeout: 15_000 });
  await expect(row.getByTestId("qual-extended")).toHaveCount(0); // on the unit's dates: no extension

  // two weeks past the unit's end date, with a reason
  const newDue = sql(`select to_char(date '${today}' + 44, 'YYYY-MM-DD')`);
  const shown = sql(`select to_char(date '${today}' + 44, 'DD/MM/YYYY')`);
  const reason = "Medical certificate supplied (ZZ e2e)";
  await row.getByTestId("qual-override").click();
  const dlg = page.getByTestId("qual-override-dialog");
  await expect(dlg).toContainText(`to ${unitEnd}`);
  await dlg.getByTestId("qual-override-due").fill(`${newDue}T23:59`);
  await expect(page.getByTestId("qual-override-save")).toBeDisabled(); // a reason first
  await dlg.getByTestId("qual-override-reason").fill(reason);
  await page.getByTestId("qual-override-save").click();
  await expect(dlg).toHaveCount(0, { timeout: 15_000 });
  await expect(row.getByTestId("qual-extended")).toContainText(`Assessment extended to ${shown}`, { timeout: 15_000 });
  await expect(row.getByTestId("qual-extended")).toHaveAttribute("title", new RegExp(reason.replace(/[()]/g, "\\$&")));
  await expect(row.getByTestId("qual-source")).toContainText(`Overridden: ${reason}`);
  expect(sql(`select count(*) from public.asm_audit_log where action = 'student_dates_override' and target_id = '${assignmentFor(id, s.student)}' and detail->>'studentId' = '${s.student}' and detail->>'reason' = '${reason}'`)).toBe("1");
  await shot(page, "extension-assignments-row");

  // the student's profile: the unit row says it too, the reason on hover
  await page.goto(`/admin/students/${s.student}`);
  await page.getByRole("tab", { name: /^Qualifications/ }).click({ timeout: 30_000 }); // the units are on the Qualifications tab now
  const chip = page.getByTestId("unit-assessment-extended").first();
  await expect(chip).toContainText(`Assessment extended to ${shown}`, { timeout: 30_000 });
  await expect(chip).toHaveAttribute("title", new RegExp(reason.replace(/[()]/g, "\\$&")));
  await shot(page, "extension-profile-unit-row");

  // the student's list: the new due date
  await signInStaff(page, s.email, "/agency/assessments");
  await expect(page.getByText(`End ${sql(`select to_char(date '${today}' + 44, 'FMDD Mon YYYY')`)}`).first()).toBeVisible({ timeout: 30_000 });
});

test("PDF-WORKBOOK RIICWD525E on its workbook: 36 steps, 1.2 asks for its parts a-p, Appendix B optional, nothing of the trainer's", async ({ page }) => {
  test.skip(!RII_PDF, "the RIICWD525E workbook is not on this machine (set ASM_WORKBOOK)");
  test.setTimeout(300_000);
  const assignment = await publishWorkbook(page, RII_PDF!, 28);
  riiAssignment = assignment;
  const base = `/agency/assessments/${assignment}`;
  await signInStaff(page, student.email, base);
  await expect(page.getByTestId("wizard-step-count")).toHaveText("Step 1 of 36", { timeout: 30_000 });
  await page.goto(`${base}?step=q-1.2`);
  await expect(page.getByTestId("answer-text")).toHaveCount(16);
  await expect(page.locator("label", { hasText: "e. Geotechnical management" })).toBeVisible();
  await page.getByTestId("answer-text").first().fill("AS 2150 Hot mix asphalt; AS 1289 soil testing; Austroads guides.");
  await expect(page.getByTestId("autosave")).toContainText(/Saved/, { timeout: 10_000 });
  await page.goto(`${base}?step=q-2.1.9`);
  await expect(page.getByTestId("answer-table")).toHaveCount(2);
  await expect(page.getByTestId("step-question").getByRole("columnheader")).not.toContainText(["Signature / Authority (Assessor Use)"]);
  await page.goto(`${base}?step=evaluation`);
  await expect(page.getByTestId("rating-row")).toHaveCount(18);
  await page.goto(`${base}?step=review`);
  await expect(page.getByTestId("review-missing")).toContainText("Q1.2:");
  await expect(page.getByTestId("review-missing")).toContainText("Sign once below: your signature covers every declaration listed.");
  await expect(page.getByTestId("review-missing")).not.toContainText("valuation");
});

test("PDF-WORKBOOK autosave: a failed save, offline / online and an expired sign-in never show Saved, keep the answers and save them; leaving and signing out ask first; drafts belong to their student", async ({ page }) => {
  test.skip(!riiAssignment, "needs the RIICWD525E draft above");
  test.setTimeout(300_000);
  const base = `/agency/assessments/${riiAssignment}`;
  const attemptId = sql(`select id from public.asm_attempts where assignment_id = '${riiAssignment}' and attempt_no = 1`);
  const onServer = (text: string) => sql(`select (position('${text}' in responses::text) > 0)::text from public.asm_attempts where id = '${attemptId}'`);
  // unsaved answers are kept under asm-draft:<signed-in user>:<attempt>
  const userId = sql(`select id from auth.users where email = '${student.email}'`);
  const myKey = `asm-draft:${userId}:${attemptId}`;
  const inBrowser = () => page.evaluate((k) => window.localStorage.getItem(k), myKey);
  await signInStaff(page, student.email, `${base}?step=q-1.2`);
  const box = page.getByTestId("answer-text").first();
  const status = page.getByTestId("autosave");
  await expect(box).toBeVisible({ timeout: 30_000 });
  await readNotice(page);

  // 1. the server refuses the save: "Not saved, retrying…", never "Saved"; leaving asks first; retried until it goes through
  await failDraftSave(page, 500, { code: "57014", message: "canceling statement due to statement timeout" });
  await box.fill("FAILED-SAVE-ONE");
  await expect(status).toHaveText("Not saved, retrying…", { timeout: 10_000 });
  expect(await inBrowser()).toContain("FAILED-SAVE-ONE");
  await page.getByRole("link", { name: "My learning" }).first().click();
  await expect(page.getByTestId("unsaved-dialog")).toBeVisible();
  await page.getByTestId("unsaved-stay").click();
  await expect(page).toHaveURL(new RegExp(riiAssignment));
  await expect(status).not.toContainText("Saved");
  expect(onServer("FAILED-SAVE-ONE")).toBe("false");
  await page.unroute(STUDENT_RPC);
  await expect(status).toContainText("Saved", { timeout: 40_000 });
  expect(onServer("FAILED-SAVE-ONE")).toBe("true");
  expect(await inBrowser()).toBeNull();

  // 2. offline: "Offline, will save when reconnected", the answers kept in the browser, saved by themselves when back online
  await page.context().setOffline(true);
  await box.fill("OFFLINE-TWO");
  await expect(status).toHaveText("Offline, will save when reconnected", { timeout: 10_000 });
  expect(await inBrowser()).toContain("OFFLINE-TWO");
  expect(onServer("OFFLINE-TWO")).toBe("false");
  await page.context().setOffline(false);
  await expect(status).toContainText("Saved", { timeout: 40_000 });
  expect(onServer("OFFLINE-TWO")).toBe("true");
  expect(await inBrowser()).toBeNull();

  // 3. the sign-in expired: "Session expired, sign in again", nothing typed is lost, saved after signing in again
  await failDraftSave(page, 401, { code: "PGRST301", message: "JWT expired" });
  await box.fill("EXPIRED-THREE");
  await expect(status).toHaveText("Session expired, sign in again", { timeout: 10_000 });
  expect(await inBrowser()).toContain("EXPIRED-THREE");
  await page.unroute(STUDENT_RPC);
  // the sign-in is really gone now (the stored session removed), as when it expires
  await page.evaluate(() => { for (const k of Object.keys(window.localStorage)) if (/^sb-.*-auth-token$/.test(k)) window.localStorage.removeItem(k); });
  await page.getByTestId("sign-in-again").click();
  await page.waitForURL(/\/login/, { timeout: 20_000 });
  await page.getByRole("tab", { name: "Sign in" }).click();
  await page.locator('input[name="email"]').fill(student.email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: /^sign in$/i }).last().click();
  await page.waitForURL(new RegExp(`/agency/assessments/${riiAssignment}`), { timeout: 30_000 });
  await expect(page.getByTestId("answer-text").first()).toHaveValue("EXPIRED-THREE", { timeout: 30_000 });
  await expect(page.getByTestId("autosave")).toContainText("Saved", { timeout: 40_000 });
  expect(onServer("EXPIRED-THREE")).toBe("true");
  expect(await inBrowser()).toBeNull();

  // 4. answers kept for another person on this browser are never shown to this student (and are not theirs to delete)
  const otherKey = `asm-draft:00000000-0000-4000-8000-0000000000ff:${attemptId}`;
  const otherCopy = sql(`select responses::text from public.asm_attempts where id = '${attemptId}'`).replace("EXPIRED-THREE", "OTHER-STUDENT");
  await page.evaluate(([k, v]) => window.localStorage.setItem(k, JSON.stringify({ v: JSON.parse(v), at: Date.now() })), [otherKey, otherCopy]);
  await page.reload();
  await expect(page.getByTestId("answer-text").first()).toHaveValue("EXPIRED-THREE", { timeout: 30_000 });
  expect(onServer("OTHER-STUDENT")).toBe("false");
  expect(await page.evaluate((k) => window.localStorage.getItem(k) !== null, otherKey)).toBe(true);
  await page.evaluate((k) => window.localStorage.removeItem(k), otherKey);

  // 4b. leftovers are kept 7 days at most: an 8-day-old copy is deleted when the app opens, a 6-day-old one stays
  const day = 24 * 60 * 60 * 1000;
  await page.evaluate(([oldK, newK, d]) => {
    window.localStorage.setItem(oldK, JSON.stringify({ v: {}, at: Date.now() - 8 * Number(d) }));
    window.localStorage.setItem(newK, JSON.stringify({ v: {}, at: Date.now() - 6 * Number(d) }));
  }, [`asm-draft:00000000-0000-4000-8000-0000000000aa:${attemptId}`, `asm-draft:00000000-0000-4000-8000-0000000000bb:${attemptId}`, String(day)]);
  await page.reload();
  await expect(page.getByTestId("answer-text").first()).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("asm-draft:")).sort())).toEqual([`asm-draft:00000000-0000-4000-8000-0000000000bb:${attemptId}`]);
  await page.evaluate(() => { for (const k of Object.keys(window.localStorage)) if (k.startsWith("asm-draft:")) window.localStorage.removeItem(k); });

  // 5. signing out with unsaved answers asks first: Cancel keeps them (saved once the server answers again, then deleted);
  //    "Discard them and sign out" deletes them; a saved draft never needs asking
  const signOut = async () => { await page.locator("button[aria-haspopup=menu]").first().click(); await page.getByRole("button", { name: "Sign out" }).click(); };
  await failDraftSave(page, 500, { code: "57014", message: "canceling statement due to statement timeout" });
  await box.fill("UNSAVED-FOUR");
  await expect(status).toHaveText("Not saved, retrying…", { timeout: 10_000 });
  await signOut();
  await expect(page.getByTestId("signout-unsaved")).toContainText("You have unsaved answers. Reconnect to save them, or they'll be lost when you sign out.");
  await page.getByTestId("signout-cancel").click();
  await expect(page.getByTestId("signout-unsaved")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(riiAssignment));
  expect(await inBrowser()).toContain("UNSAVED-FOUR");
  await page.unroute(STUDENT_RPC);
  await expect(status).toContainText("Saved", { timeout: 40_000 });
  expect(onServer("UNSAVED-FOUR")).toBe("true");
  expect(await inBrowser()).toBeNull();
  await failDraftSave(page, 500, { code: "57014", message: "canceling statement due to statement timeout" });
  await box.fill("DISCARDED-FIVE");
  await expect(status).toHaveText("Not saved, retrying…", { timeout: 10_000 });
  await signOut();
  await page.getByTestId("signout-discard").click();
  await page.waitForURL(/\/login/, { timeout: 20_000 });
  expect(await page.evaluate((id) => Object.keys(window.localStorage).filter((k) => k.startsWith(`asm-draft:${id}:`)).length, userId)).toBe(0);
  await page.unroute(STUDENT_RPC);
  expect(onServer("DISCARDED-FIVE")).toBe("false");
});

test("PDF-WORKBOOK a trainer of another intake is refused the marking view", async ({ page }) => {
  test.skip(!cpcAssignment, "needs the CPCCPD2012 submission above");
  const attemptId = sql(`select id from public.asm_attempts where assignment_id = '${cpcAssignment}' order by attempt_no desc limit 1`);
  await signInStaff(page, otherTrainer.email, `/staff/assessments/attempts/${attemptId}`);
  await expect(page.getByRole("alert")).toContainText(/Not your attempt/, { timeout: 15_000 });
  await expect(page.getByTestId("pdf-marking")).toHaveCount(0);
  expect(sql(`select count(*) from public.asm_audit_log where actor = (select id from auth.users where email = '${otherTrainer.email}')`)).toBe("0");
});

test("PDF-WORKBOOK unit mapping: AI suggestions (lab stand-in) are ticks to confirm, keyed by the printed question numbers; version 2 publishes", async ({ page }) => {
  test.skip(!cpcAssignment, "needs the CPCCPD2012 assessment above");
  test.setTimeout(240_000);
  const assessment = sql(`select assessment_id from public.asm_assignments where id = '${cpcAssignment}'`);
  const q11 = sql(`select q->>'label' from public.asm_assessments a join public.asm_versions v on v.id = a.current_version_id cross join lateral jsonb_array_elements(v.template->'questions') q where a.id = '${assessment}' and q->>'key' = '1.1'`);
  // the workbook tests before this one give the unit the code of their own workbook; a new draft needs this workbook's unit
  sql(`update public.cms_course_units set code = 'E2EG' || upper(substr(md5(id), 1, 5)) where code = 'CPCCPD2012' and id <> '${unitId}' and course_id = (select course_id from public.cms_course_units where id = '${unitId}')`);
  sql(`update public.cms_course_units set code = 'CPCCPD2012' where id = '${unitId}'`);
  // the unit's requirements (as training.gov.au would give them): one says what Q1 of task 1 asks, one is unrelated
  sql(`insert into public.asm_unit_elements(unit_id, kind, code, text) values ('${unitId}', 'performance_criterion', 'P4.1', $q$${q11}$q$), ('${unitId}', 'knowledge_evidence', 'P4.KE', 'Orbital mechanics of distant moons')`);
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/assessments/${assessment}?tab=mapping`);
  await expect(page.getByTestId("mapping-panel")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("ai-suggest").click();
  const row = page.getByTestId("suggestion-row").first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText("Task 1 · Q1");
  expect(sql(`select string_agg(question_id || ':' || state, ',') from public.asm_mapping_suggestions where assessment_id = '${assessment}'`)).toMatch(/1\.1:suggested/);
  expect(sql(`select count(*) from public.asm_unit_mappings m join public.asm_versions v on v.id = m.version_id where v.assessment_id = '${assessment}'`)).toBe("0"); // a suggestion is never a mapping
  await row.getByRole("button", { name: /^Confirm:/ }).click();
  await expect.poll(() => sql(`select count(*) from public.asm_unit_mappings m join public.asm_versions v on v.id = m.version_id where v.assessment_id = '${assessment}' and v.status = 'draft' and m.question_id = '1.1'`), { timeout: 20_000 }).toBe("1");
  await expect.poll(() => sql(`select state from public.asm_mapping_suggestions where assessment_id = '${assessment}' and question_id = '1.1' limit 1`)).toBe("confirmed");
  // the mapping change started version 2 (the workbook carried over); it publishes
  await page.reload();
  await expect(page.getByTestId("version-line")).toContainText("Editing v2 draft", { timeout: 30_000 });
  await page.getByTestId("publish-version").click();
  await page.getByRole("button", { name: "Publish", exact: true }).last().click();
  await expect(page.getByTestId("status-badge")).toHaveText("Published", { timeout: 15_000 });
  expect(sql(`select v.version_no || ':' || (v.template is not null)::text from public.asm_assessments a join public.asm_versions v on v.id = a.current_version_id where a.id = '${assessment}'`)).toBe("2:true");
});

test("PDF-WORKBOOK copy assessment: the copy has its own workbook file, the fields and the mapping", async ({ page }) => {
  test.skip(!cpcAssignment, "needs the CPCCPD2012 assessment above");
  test.setTimeout(180_000);
  const assessment = sql(`select assessment_id from public.asm_assignments where id = '${cpcAssignment}'`);
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/assessments/${assessment}`);
  await expect(page.getByTestId("status-badge")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Copy assessment" }).click();
  const copy = await openedAssessment(page, assessment);
  await expect(page.getByTestId("pdf-template-summary")).toContainText("54 pages · 14 questions", { timeout: 60_000 }); // drawn from the copied file
  expect(sql(`select title from public.asm_assessments where id = '${copy}'`)).toMatch(/^Copy of /);
  expect(sql(`select (v.template->'pdf'->>'path' like '${copy}/%')::text || ':' || jsonb_array_length(v.template->'fields') || ':' || (select count(*) from public.asm_unit_mappings m where m.version_id = v.id)
    from public.asm_versions v where v.assessment_id = '${copy}'`)).toBe(`true:${sql(`select jsonb_array_length(v.template->'fields') from public.asm_assessments a join public.asm_versions v on v.id = a.current_version_id where a.id = '${assessment}'`)}:1`);
  expect(sql(`select count(*) from storage.objects where bucket_id = 'assessment-templates' and name like '${copy}/%.pdf'`)).toBe("1");
  await expect(page.getByTestId("status-badge")).toHaveText("Draft");
});

test("PDF-WORKBOOK preview as learner: the admin walks the student wizard of the version; nothing is saved", async ({ page }) => {
  test.skip(!riiAssignment, "needs the RIICWD525E assessment above");
  test.setTimeout(180_000);
  const assessment = sql(`select assessment_id from public.asm_assignments where id = '${riiAssignment}'`);
  const counts = () => sql(`select (select count(*) from public.asm_attempts) || ':' || (select count(*) from public.asm_pdf_signatures) || ':' || (select count(*) from public.asm_audit_log where action <> 'office_layout_save') || ':' || (select count(*) from public.asm_attempt_snapshots)`); // opening the assessment's own page may record where its office-use box is: not the preview's
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/assessments/${assessment}`);
  const before = counts();
  await page.getByTestId("preview-learner").click();
  const dlg = page.getByTestId("learner-preview");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 1 of 36", { timeout: 60_000 });
  await expect(dlg.getByTestId("autosave")).toHaveText("Preview: nothing is saved");
  await dlg.getByTestId("wizard-next").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 2 of 36");
  await dlg.getByTestId("wizard-next").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 3 of 36");
  await expect(dlg.getByTestId("step-question")).toBeVisible({ timeout: 30_000 });
  await dlg.getByTestId("answer-text").first().fill("Preview answer, never saved");
  await dlg.getByTestId("wizard-back").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 2 of 36");
  await dlg.getByTestId("wizard-next").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 3 of 36");
  await expect(dlg.getByTestId("answer-text").first()).toHaveValue("Preview answer, never saved"); // kept while the preview is open
  await dlg.getByTestId("wizard-steps").getByRole("button").last().click();
  await expect(dlg.getByTestId("review-missing")).toContainText("Sign once below: your signature covers every declaration listed.");
  await expect(dlg.getByTestId("submit")).toBeDisabled();
  await shot(page, "pdf-preview-as-learner");
  await dlg.getByTestId("preview-close").click();
  await expect(dlg).toHaveCount(0);
  await expect(page).not.toHaveURL(/step=/);
  expect(counts()).toBe(before); // no attempt, signature, snapshot or audit row
  await page.getByTestId("preview-learner").click();
  await dlg.getByTestId("wizard-next").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 2 of 36");
  await dlg.getByTestId("wizard-next").click();
  await expect(dlg.getByTestId("wizard-step-count")).toHaveText("Step 3 of 36");
  await expect(dlg.getByTestId("answer-text").first()).toHaveValue(""); // closing forgot the answers
});

// ASM-PROGRESS-BAR (owner 2026-11-27): one continuous 6 px bar with a tick where each task starts, for any number of tasks; the task
// labels under it only when they fit (never overlapping, never outside the bar), else only the ticks and the current task's name above
// it; no segment for "Your details" or "Review & submit"; the header card as wide as the content. The workbook's questions are split
// into 1, 2, 3 and 5 tasks (the template the preview reads, rewritten in the browser), each at desktop and phone width.
type Tpl = { tasks: { number: string; title: string; firstPage: number; lastPage: number }[]; questions: { key: string; task: number | null; header: { page: number } }[]; pages: { page: number; task: number | null }[] };
function withTasks(t: Tpl, n: number): Tpl {
  const qPages = [...new Set(t.questions.map((q) => q.header.page))].sort((a, b) => a - b);
  const first = Math.min(...t.tasks.map((x) => x.firstPage)), last = Math.max(...t.tasks.map((x) => x.lastPage));
  const cuts = Array.from({ length: n }, (_, k) => qPages[Math.floor((k * qPages.length) / n)]);
  const titles = ["Knowledge questions", "Practical", "Project", "Workplace report", "Final review"];
  const tasks = cuts.map((pg, k) => ({ number: String(k + 1), title: titles[k], firstPage: k === 0 ? first : pg, lastPage: k < n - 1 ? cuts[k + 1] - 1 : last }));
  const taskOf = (page: number) => tasks.findIndex((x) => page >= x.firstPage && page <= x.lastPage) + 1 || null;
  return { ...t, tasks, questions: t.questions.map((q) => ({ ...q, task: taskOf(q.header.page) })), pages: t.pages.map((pg) => ({ ...pg, task: pg.task == null ? null : taskOf(pg.page) })) };
}
test("PDF-WORKBOOK progress bar: one bar with task ticks and labels for 1, 2, 3 and 5 tasks, desktop and phone", async ({ page }) => {
  test.skip(!riiAssignment, "needs the RIICWD525E assessment above");
  test.setTimeout(420_000);
  const assessment = sql(`select assessment_id from public.asm_assignments where id = '${riiAssignment}'`);
  const original = JSON.parse(sql(`select template::text from public.asm_versions where assessment_id = '${assessment}' and template is not null order by version_no desc limit 1`)) as Tpl;
  let n = 1;
  await page.route("**/rest/v1/rpc/asm_template_get", async (route) => {
    const res = await route.fetch(); const body = await res.json();
    if (body?.template) body.template = withTasks(body.template, n);
    await route.fulfill({ response: res, json: body });
  });
  await signInAsAdmin(page, admin.email);
  for (const tasks of [1, 2, 3, 5]) {
    n = tasks;
    const tpl = withTasks(original, n);
    const m = Math.min(n, 2); // the task the preview opens in (task 2 when there is one)
    const key = tpl.questions.find((q) => q.task === m)!.key;
    for (const [w, h, name] of [[1280, 900, "desktop"], [390, 844, "phone"]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`/admin/assessments/${assessment}?step=q-${key}`);
      await page.getByTestId("preview-learner").click();
      const dlg = page.getByTestId("learner-preview");
      await expect(dlg.getByTestId("step-question")).toHaveAttribute("data-question-key", key, { timeout: 60_000 });
      const bar = dlg.getByTestId("task-progress");
      await expect(bar).toHaveAttribute("data-tasks", String(n));
      await expect(dlg.getByTestId("progress-tick")).toHaveCount(n);
      await expect(dlg.getByTestId("progress-segment")).toHaveCount(0);
      const track = (await dlg.getByTestId("progress-track").boundingBox())!;
      expect(Math.round(track.height), `${n} tasks ${name}: the bar is 6 px`).toBe(6);
      const mode = await bar.getAttribute("data-mode");
      expect(mode, name === "desktop" ? `${n} tasks on a desktop: the labels fit` : `${n} tasks on a phone: only the ticks and the current task's name`).toBe(name === "desktop" ? "labels" : "compact");
      if (mode === "labels") {
        const boxes = (await Promise.all((await dlg.getByTestId("progress-label").all()).map((l) => l.boundingBox()))).map((b) => b!);
        expect(boxes).toHaveLength(n);
        boxes.forEach((b, i) => {
          expect(b.x, `label ${i + 1} inside the bar`).toBeGreaterThanOrEqual(track.x - 0.5);
          expect(b.x + b.width, `label ${i + 1} inside the bar`).toBeLessThanOrEqual(track.x + track.width + 0.5);
          if (i) expect(b.x, `label ${i + 1} does not overlap label ${i}`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
        });
        await expect(dlg.locator(`[data-testid=progress-label][data-task="${m}"]`)).toHaveAttribute("data-state", "current");
        await expect(dlg.getByTestId("wizard-task")).toHaveText(new RegExp(`^Task ${m} of ${n} · `));
      } else {
        await expect(dlg.getByTestId("progress-label")).toHaveCount(0);
        await expect(dlg.getByTestId("progress-caption")).toHaveText(new RegExp(`^Task ${m} of ${n} · `));
      }
      // the header card spans the wizard's content width
      const card = (await dlg.getByTestId("wizard-bar").boundingBox())!, body = (await dlg.getByTestId("pdf-wizard").boundingBox())!;
      expect(Math.abs(card.x - body.x) + Math.abs(card.width - body.width), `${n} tasks ${name}: the header card spans the content`).toBeLessThan(1.5);
      if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, `progress-${n}-tasks-${name}.png`) });
      await dlg.getByTestId("preview-close").click();
      await expect(dlg).toHaveCount(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
});

// The shared dropdown in the assessment area, and two simultaneous starts of the same assessment (moved here from the old
// walkthrough in phase 4; the race uses the published RIICWD525E workbook above)
test.describe("ASM-WORKBOOK", () => {
  const workbook = RII_PDF ?? "";
  let wbStudent: { email: string; student: string };
  let wbTrainer: { email: string };
  let wbIntake = ""; let wbAssessment = "";
  const PDFS = process.env.E2E_SHOTS_DIR ?? os.tmpdir();

  test.beforeAll(async () => {
    test.skip(!workbook, "the RIICWD525E workbook PDF is not on this machine (set ASM_WORKBOOK)");
    const course = sql(`select id from public.cms_courses where code = 'RII50520'`) || `course-e2e-rii-${RUN}`;
    sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', 'e2e-rii-${RUN}', 'RII50520', 'Diploma of Civil Construction Design', 'Draft', 'Face to Face', '0403', '331212', 'Diploma') on conflict (id) do nothing`);
    // an earlier run leaves the course and unit in the lab: reuse them
    const unit = sql(`select id from public.cms_course_units where course_id = '${course}' and code = 'RIICWD525E'`) || `unit-e2e-riicwd525e-${RUN}`;
    sql(`insert into public.cms_course_units(id, course_id, code, name) values ('${unit}', '${course}', 'RIICWD525E', 'Select Pavement surfacing') on conflict (id) do nothing`);
    wbIntake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${course}', date '2026-01-05', date '${UNIT_END}', 'WB ${RUN}') returning id`).split("\n")[0];
    sql(`insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${wbIntake}', '${unit}', date '2026-01-05', date '${UNIT_END}')`);
    wbStudent = await createStudentLogin("wb-student");
    enrol(wbIntake, wbStudent.student);
    const t = person("wb-trainer");
    const auth = await createAuthUser(t.email);
    const profile = sql(`alter table hr.staff_profiles disable trigger staff_status_guard;
      insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, phone_e164, status) values ('${auth}', 'Wendy', 'Workbook', '${t.email}', '${t.phone}', 'active') returning id;
      alter table hr.staff_profiles enable trigger staff_status_guard;`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l)) ?? "";
    sql(`insert into public.intake_trainers(intake_id, staff_id) values ('${wbIntake}', '${profile}')`);
    sql(`insert into hr.staff_roles(profile_id, role, granted_by) values ('${profile}', 'trainer', '${auth}')`);
    wbTrainer = { email: t.email };
  });

  /** One screenshot of the wizard at 1440 x 1400 (the dialog scrolls inside the page, so a full-page shot would miss it). */
  async function reviewShot(page: Page, name: string, target?: ReturnType<Page["locator"]>): Promise<void> {
    const dir = process.env.E2E_SHOTS_DIR;
    if (!dir) return;
    const original = page.viewportSize();
    await page.setViewportSize({ width: 1440, height: 1400 });
    await page.waitForTimeout(300);
    if (target) await target.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(dir, `${name}.png`) });
    if (original) await page.setViewportSize(original);
  }

  test("UI-SELECT: the searchable dropdown in the assessment area and on other pages (search, groups, dialog, keyboard, clear)", async ({ page }) => {
    test.setTimeout(240_000);
    await signInAsAdmin(page, admin.email);
    const list = page.getByRole("listbox");

    // Library course filter: search box (more than 7 courses), filtering, Enter picks, the optional filter clears
    // a freshly built lab has only a few courses: add draft filler courses so the list is long enough for its search box
    for (let n = Number(sql(`select count(*) from public.cms_courses`)); n < 9; n++) {
      sql(`insert into public.cms_courses(id, slug, code, name, status) values ('course-e2e-fill-${RUN}-${n}', 'e2e-fill-${RUN}-${n}', 'ZZF${n}${RUN.slice(-4).toUpperCase()}', 'E2E filler course ${n}', 'Draft')`);
    }
    await page.goto("/admin/assessments");
    const course = page.getByRole("combobox", { name: "Course" });
    await course.click();
    await expect(list).toBeVisible();
    await expect(page.locator("select[data-testid=library-course-filter]")).toBeAttached(); // the real <select> is still in the page
    const search = page.getByRole("searchbox", { name: "Search the options" });
    await expect(search).toBeFocused();
    await search.fill("rii50");
    await expect(list.getByRole("option")).toHaveCount(1);
    await expect(list.getByRole("option").first()).toContainText("RII50520");
    await reviewShot(page, "dd-1-library-filter-search", course);
    await page.keyboard.press("Enter");
    await expect(list).toHaveCount(0);
    await expect(course).toContainText("RII50520");
    await expect(selectOf(course)).not.toHaveValue("");
    await course.locator('[aria-label="Clear"]').click();
    await expect(course).toContainText("All courses");
    await expect(selectOf(course)).toHaveValue("");

    // inside the Add assessment dialog: the list opens in a portal over the dialog; Escape closes the list, not the dialog
    await page.goto("/admin/assessments");
    await page.getByRole("button", { name: "New assessment" }).first().click();
    const wizard = page.getByRole("dialog", { name: "Add assessment" });
    await wizard.getByTestId("new-assessment-skip").click();
    const qual = wizard.getByRole("combobox", { name: "Qualification" });
    await expect(async () => { if (!(await list.isVisible())) await qual.click(); await expect(list).toBeVisible({ timeout: 2_000 }); }).toPass({ timeout: 20_000 });
    await page.getByRole("searchbox", { name: "Search the options" }).fill("RII50520");
    await page.keyboard.press("Enter");
    await qual.click();
    await expect(list).toBeVisible();
    await reviewShot(page, "dd-2-wizard-qualification-in-dialog", qual);
    await page.getByRole("searchbox", { name: "Search the options" }).fill("zzzz");
    await expect(page.getByText("No qualifications match")).toBeVisible();
    await reviewShot(page, "dd-3-no-match", qual);
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(wizard).toBeVisible();
    await expect(qual).toBeFocused();
    // keyboard: arrows open the unit list, Enter keeps the unit
    const unit = wizard.getByRole("combobox", { name: "Unit" });
    await expect(unit).toBeEnabled({ timeout: 15_000 });  // its units are loaded
    await unit.focus();
    await page.keyboard.press("ArrowDown");
    await expect(list).toBeVisible();
    await expect(list.getByRole("option").first()).toBeVisible();
    await list.getByRole("option", { name: /RIICWD525E/ }).first().click();
    await expect(unit).toContainText("RIICWD525E");
    await wizard.getByRole("button", { name: "Cancel" }).click();
    await expect(wizard).toHaveCount(0);

    // other pages that had native selects (Assessments › Settings follows the Business Rules since batch 3: read-only there)

    await page.goto("/admin/integrations/logs");
    const severity = page.getByRole("combobox", { name: /Severity/ });
    await severity.click();
    await expect(list).toBeVisible();
    await reviewShot(page, "dd-7-integration-logs", severity);
    await list.getByRole("option").nth(1).click();
    await expect(list).toHaveCount(0);
    await expect(selectOf(severity)).not.toHaveValue("");

    // Certificates took the place of the completion page and has no course dropdown: Master calendars has one
    await page.goto("/admin/lms/master-calendar");
    const lmsCourse = page.getByRole("combobox", { name: /Course/ }).first();
    // it lists courses with a finished setup: without one it is closed and says so (ONLY-WHAT-CAN-BE-DONE), it never waits for ever
    await expect(lmsCourse).not.toHaveAttribute("title", /Loading/, { timeout: 60_000 });
    if (await lmsCourse.isEnabled()) {
      await lmsCourse.click();
      await expect(list).toBeVisible();
      // the search box appears only with more than 7 options (depends on how many courses the lab holds)
      const lmsSearch = page.getByRole("searchbox", { name: "Search the options" });
      if (await lmsSearch.count()) await lmsSearch.fill("RII");
      await reviewShot(page, "dd-8-lms-completion-course", lmsCourse);
      await page.keyboard.press("Escape");
    } else await expect(lmsCourse).toHaveAttribute("title", "No course has finished its setup");

    // a phone: the list fits the screen
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/assessments");
    await page.getByRole("combobox", { name: "Course" }).click();
    const box = await list.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBeTruthy();
    if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, "dd-9-phone.png") });
  });

  /**
   * ASM-OPEN-RACE (owner, 2026-11-23): two simultaneous starts of the same assessment by the same student. A fresh assignment each
   * time (one per intake), the student enrolled in its intake.
   */
  function freshAssignment(tag: string): string {
    const course = sql(`select course_id from public.asm_assessments where id = '${wbAssessment}'`);
    const unit = sql(`select unit_id from public.asm_assessments where id = '${wbAssessment}'`);
  sql(`insert into public.course_fee_items(course_id, item_type, label, amount_cents, included_in_total, refundable) values ('${course}', 'tuition', 'Tuition', 100000, true, false) on conflict do nothing`); // a course needs its tuition fee before it is published
    const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${course}', date '2026-01-05', date '${UNIT_END}', 'Race ${tag} ${RUN}') returning id`).split("\n")[0];
    sql(`insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${intake}', '${unit}', date '2026-01-05', date '${UNIT_END}')`);
    // MULTI-COURSE (MC-1): one course runs at a time, so the course of an earlier test is finished first
    sql(`set session_replication_role = replica; update public.intake_enrolments set status = 'completed' where student_id = '${wbStudent.student}' and course_id is distinct from '${course}' and status in ('active', 'deferred', 'suspended')`);
    enrol(intake, wbStudent.student);
    return sql(`insert into public.asm_assignments(assessment_id, version_id, intake_id, due_at, late_until)
      select a.id, v.id, '${intake}', now() + interval '30 days', now() + interval '40 days' from public.asm_assessments a join public.asm_versions v on v.assessment_id = a.id and v.status = 'published'
      where a.id = '${wbAssessment}' returning id`).split("\n")[0];
  }
  /** One database session as the student (psql in the lab's database container), run in the background. */
  function studentSession(uid: string, body: string): Promise<{ code: number; out: string }> {
    return new Promise((resolve) => {
      const child = spawn("docker", ["exec", "-i", process.env.E2E_DB_CONTAINER ?? "supabase_db_skyline-staff-lab", "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"]);
      let out = "";
      child.stdout.on("data", (d) => { out += String(d); });
      child.stderr.on("data", (d) => { out += String(d); });
      child.on("close", (code) => resolve({ code: code ?? 1, out }));
      child.stdin.end(`begin;
        select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true);
        select set_config('app.tenant_id', '${rtoOf()}', true);  -- the RTO of the web address the student is on
        set local role authenticated;
        ${body}
        commit;`);
    });
  }
  const attemptOf = (out: string) => out.match(/"attempt":\s*\{[^{}]*?"id":\s*"([0-9a-f-]{36})"/)?.[1] ?? out.match(/"id":\s*"([0-9a-f-]{36})"[^{}]*"attemptNo"/)?.[1] ?? "";

  test("ASM-OPEN-RACE: two simultaneous starts give the student one open attempt, and neither start fails", async () => {
    test.setTimeout(120_000);
    test.skip(!riiAssignment, "needs the published RIICWD525E workbook above");
    wbAssessment = sql(`select assessment_id from public.asm_assignments where id = '${riiAssignment}'`);
    const uid = sql(`select id from auth.users where lower(email) = lower('${wbStudent.email}')`);
    // 1. deterministic: session A creates attempt 1 and keeps its transaction open for 2 s; session B starts meanwhile, waits for
    //    A's lock, and must get A's attempt instead of "The student already has an open attempt"
    const one = freshAssignment("A");
    const open = `select (public.asm_student('assessment_open', jsonb_build_object('assignmentId', '${one}')))::text;`;
    const a = studentSession(uid, `${open} select pg_sleep(2);`);
    await new Promise((r) => setTimeout(r, 600));
    const b = studentSession(uid, open);
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.out).not.toMatch(/ERROR/);
    expect(rb.out).not.toMatch(/already has an open attempt|ERROR/);
    expect(attemptOf(rb.out)).toBe(attemptOf(ra.out));
    expect(sql(`select count(*) || ':' || count(*) filter (where state = 'draft') from public.asm_attempts where assignment_id = '${one}'`)).toBe("1:1");
    // 2. the app's own call twice at the same moment (REST, as the page does on a double load), on another fresh assignment
    const two = freshAssignment("B");
    const client = anonClient();
    const { error: signInError } = await client.auth.signInWithPassword({ email: wbStudent.email, password: PASSWORD });
    expect(signInError).toBeNull();
    const call = () => client.rpc("asm_student", { p_action: "assessment_open", p_data: { assignmentId: two } });
    const results = await Promise.all([call(), call(), call()]);
    expect(results.map((r) => r.error?.message ?? "ok")).toEqual(["ok", "ok", "ok"]);
    const ids = new Set(results.map((r) => (r.data as { attempt: { id: string } }).attempt.id));
    expect(ids.size).toBe(1);
    expect(sql(`select count(*) from public.asm_attempts where assignment_id = '${two}' and state = 'draft'`)).toBe("1");
    // 3. the database still refuses a second open attempt written directly (asm_attempts_one_open)
    expect(() => sql(`insert into public.asm_attempts(assignment_id, version_id, student_id, attempt_no, due_at)
      select assignment_id, version_id, student_id, attempt_no + 1, due_at from public.asm_attempts where assignment_id = '${two}'`)).toThrow(/asm_attempts_one_open/);
  });
});

// ASM-ANY-LAYOUT (owner 2026-11-27): a workbook of another layout (CPCCPD3035): fields by rules, the rest classified by the AI (the
// lab's stand-in), each AI field marked and accepted or rejected (Publish waits), an empty area added with one click, the decisions
// kept as the layout's profile.
test("PDF-WORKBOOK any layout: CPCCPD3035 by rules, AI fields to accept, click an empty area, Publish waits, the layout profile is kept", async ({ page }) => {
  const anyPdf = workbook("CPCCPD3035_Student Assessment Pack.pdf", "ASM_WORKBOOK_3");
  test.skip(!anyPdf, "the CPCCPD3035 workbook is not on this machine (set ASM_WORKBOOK_3)");
  test.setTimeout(300_000);
  sql("delete from public.asm_layout_profiles"); // a layout seen for the first time
  sql(`update public.cms_course_units set code = 'CPCCPD3035' where id = '${unitId}'`); // the workbook's own unit
  await signInAsAdmin(page, admin.email);
  const { url, id } = await createFromUnit(page, courseId, unitId);
  await page.goto(`${url}?tab=pdf`);
  await page.getByTestId("pdf-template-file").setInputFiles(anyPdf!);
  await expect(page.getByTestId("pdf-template-summary")).toContainText("19 questions", { timeout: 120_000 });
  // rules first; the AI only for the 35 areas left, on 7 pages; every call logged against the workbook
  await expect(page.getByTestId("pdf-template-ai")).toContainText("asked about 35 areas on 7 pages");
  expect(sql(`select count(*) || ':' || count(distinct page) from public.asm_ai_usage where assessment_id = '${id}'`)).toBe("7:7");
  await expect(page.getByTestId("pdf-template-ai-pending")).toBeVisible();
  await expect(page.getByTestId("field-badge").first()).toHaveText("AI", { timeout: 30_000 });
  // an empty area no field covers: one click adds a field of exactly its size
  const before = await page.getByTestId("placed-field").count();
  const slot = page.getByTestId("empty-slot").first();
  await slot.scrollIntoViewIfNeeded(); await slot.click();
  await expect(page.getByTestId("placed-field")).toHaveCount(before + 1);
  // saved with AI fields still pending: Publish is refused until each is accepted or rejected
  await page.getByTestId("pdf-template-save").click();
  await expect(page.getByTestId("pdf-template-summary")).not.toContainText("Not saved", { timeout: 30_000 });
  // the server refuses Publish as the signed-in admin (checked in a rolled-back call)
  const adminUser = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  expect(sql(`begin; select set_config('request.jwt.claim.sub', '${adminUser}', true), set_config('role', 'authenticated', true);
    select (public.asm_admin('version_publish', jsonb_build_object('assessmentId', '${id}'::uuid)))->'errors'->0->>'code'; rollback;`).split("\n")).toContain("ai_pending");
  await page.getByTestId("ai-accept-all").click();
  await expect(page.getByTestId("pdf-template-ai-pending")).toHaveCount(0);
  await page.getByTestId("pdf-template-save").click();
  await expect(page.getByTestId("pdf-template-summary")).not.toContainText("Not saved", { timeout: 30_000 });
  expect(sql(`select count(*) from jsonb_array_elements((select template->'fields' from public.asm_versions where assessment_id = '${id}' and status = 'draft')) f where f->>'review' = 'pending'`)).toBe("0");
  // what was decided is kept for later workbooks of this layout
  expect(Number(sql(`select coalesce(max(jsonb_array_length(corrections)), 0) from public.asm_layout_profiles`))).toBeGreaterThan(0);
  // the next reading of this layout uses the profile: no AI call
  await page.getByRole("button", { name: "Find fields again" }).click();
  await expect(page.getByTestId("pdf-template-ai")).toContainText("by this layout's saved profile; no AI needed", { timeout: 120_000 });
  expect(sql(`select count(*) from public.asm_ai_usage where assessment_id = '${id}'`)).toBe("7");
  sql(`delete from public.asm_assessments where id = '${id}'`);
});

// ASSESSMENT-PANEL (owner 2026-12-04): an assessment opens in a drawer like the student drawer, from the Assessments list, from
// LMS › Units › the unit › Resources and from the student drawer's units; Back closes it; Previous / Next skip archived assessments;
// the old address /admin/assessments/<id>?tab=... opens the same drawer on that tab. Drafts open too.
test("ASSESSMENT-PANEL the assessment drawer from Assessments, Units and the student drawer; Back closes it; Previous / Next skip archived", async ({ page }) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page, admin.email);
  const made = [await createFromUnit(page, courseId, unitId), await createFromUnit(page, courseId, unitId), await createFromUnit(page, courseId, unitId)];
  const [a, b, c] = made.map((m) => m.id);
  // the list is newest first: C, B (archived), A, so B sits between the other two
  made.forEach((m, i) => sql(`update public.asm_assessments set title = 'ZZ Panel ${"ABC"[i]} ${RUN}'${i === 1 ? ", archived_at = now()" : ""} where id = '${m.id}'`));
  const idOf = () => new URL(page.url()).searchParams.get("assessment");

  // the list (archived shown): Next from the one before the archived B goes past B
  await page.goto("/admin/assessments");
  await page.getByPlaceholder("Search title or code").fill(`ZZ Panel`);
  await page.getByText("Show archived").click();
  const titles = page.getByTestId("library-open");
  await expect(titles.filter({ hasText: `ZZ Panel B ${RUN}` })).toHaveCount(1);
  const order = (await titles.allInnerTexts()).map((t) => new RegExp(`ZZ Panel ([ABC]) ${RUN}`).exec(t)?.[1]).filter((x): x is string => Boolean(x));
  const ids: Record<string, string> = { A: a, B: b, C: c };
  const before = order[order.indexOf("B") - 1] ?? order[order.indexOf("B") + 1];
  const after = order[order.indexOf("B") + 1] ?? order[order.indexOf("B") - 1];
  await titles.filter({ hasText: `ZZ Panel ${before} ${RUN}` }).click();
  await expect(page.getByTestId("assessment-panel")).toBeVisible();
  expect(idOf()).toBe(ids[before]);
  await expect(page.getByTestId("status-badge")).toHaveText("Draft", { timeout: 30_000 }); // drafts open too
  await page.getByTestId(order.indexOf("B") > order.indexOf(before) ? "assessment-panel-next" : "assessment-panel-prev").click();
  await expect.poll(idOf).toBe(ids[after]); // the archived B is skipped
  await expect(page.getByTestId("assessment-panel")).toContainText(`ZZ Panel ${after} ${RUN}`);
  await shot(page, "assessment-drawer-from-assessments");
  await page.goBack(); // the browser's Back closes the drawer
  await expect(page.getByTestId("assessment-panel")).toHaveCount(0);
  expect(idOf()).toBeNull();
  await expect(page).toHaveURL(/\/admin\/assessments(\?|$)/);

  // the old address opens the list with the drawer on that tab; the close arrow closes it
  await page.goto(`/admin/assessments/${a}?tab=settings`);
  await expect(page.getByTestId("assessment-panel")).toBeVisible();
  await expect.poll(() => new URL(page.url()).search).toContain(`assessment=${a}`);
  expect(new URL(page.url()).searchParams.get("atab")).toBe("settings");
  await page.getByTestId("assessment-panel-close").click();
  await expect(page.getByTestId("assessment-panel")).toHaveCount(0);

  // ASM-LINKED-FILES: three uploaded files in Assessments: one linked to the draft A, one to the archived B, one not linked.
  const job = sql(`insert into public.lms_resource_imports(tenant_id, created_by) select tenant_id, (select id from auth.users where email = '${admin.email}') from public.cms_course_units where id = '${unitId}' returning id`).split("\n")[0];
  sql(`with f as (insert into public.lms_resource_import_files(import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
      ('${job}', 'ZZ Pack A ${RUN}.pdf', 'ZZ Pack A ${RUN}.pdf', '${job}/a', 100, 'pdf', 'imported', 'sha-zz-pack-a-${RUN}', jsonb_build_object('category', 'assessment', 'confidentiality', 'student_safe', 'unitCode', (select code from public.cms_course_units where id = '${unitId}'))),
      ('${job}', 'ZZ Pack B ${RUN}.pdf', 'ZZ Pack B ${RUN}.pdf', '${job}/b', 100, 'pdf', 'imported', 'sha-zz-pack-b-${RUN}', jsonb_build_object('category', 'assessment', 'confidentiality', 'student_safe', 'unitCode', (select code from public.cms_course_units where id = '${unitId}'))),
      ('${job}', 'ZZ Loose Pack ${RUN}.pdf', 'ZZ Loose Pack ${RUN}.pdf', '${job}/c', 100, 'pdf', 'imported', 'sha-zz-pack-c-${RUN}', jsonb_build_object('category', 'assessment', 'confidentiality', 'student_safe', 'unitCode', (select code from public.cms_course_units where id = '${unitId}')))
      returning id, name, sha256)
    insert into public.lms_unit_resources(tenant_id, unit_id, file_id, title, category, audience, security_hold, sha256, published_at, assessment_id)
    select u.tenant_id, u.id, f.id, replace(f.name, '.pdf', ''), 'assessment', 'staff', false, f.sha256, now(),
      case when f.name like 'ZZ Pack A%' then '${a}'::uuid when f.name like 'ZZ Pack B%' then '${b}'::uuid end
    from f, public.cms_course_units u where u.id = '${unitId}'`);

  // LMS › Units › the unit › Resources: the unit's assessments (draft or published), open in the drawer; + Create assessment
  await page.goto(`/admin/lms/units?course=${encodeURIComponent(courseId)}&unit=${encodeURIComponent(unitId)}`);
  await page.getByRole("button", { name: /^Assessments [0-9]+ assessments? · 2 files$/ }).click({ timeout: 30_000 });
  await expect(page.getByTestId("unit-assessments")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("unit-assessment-create")).toBeVisible();
  const row = page.getByTestId("unit-assessment-row").filter({ hasText: `ZZ Panel A ${RUN}` });
  await expect(row).toContainText("Draft");
  await expect(page.getByTestId("unit-assessment-row").filter({ hasText: `ZZ Panel B ${RUN}` })).toHaveCount(0); // archived: not listed
  // a file linked to a listed assessment shows only on its row; linked to the archived B or not linked, it stays in the file table
  const fileRow = (name: string) => page.locator("tr").filter({ hasText: name });
  await expect(row.getByTestId("unit-assessment-file")).toContainText(`ZZ Pack A ${RUN}.pdf`);
  await expect(row).toContainText("Workbook not set up yet");
  await expect(fileRow(`ZZ Pack A ${RUN}`)).toHaveCount(0);
  await expect(fileRow(`ZZ Pack B ${RUN}`)).toHaveCount(1);
  await expect(fileRow(`ZZ Loose Pack ${RUN}`).getByRole("button", { name: "Create assessment from this file" })).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await shot(page, "unit-assessments-linked-file");
  // Keep as file only: the file is back in the file table and the count follows
  await row.getByTestId("unit-assessment-unlink").click();
  await expect(fileRow(`ZZ Pack A ${RUN}`)).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Assessments [0-9]+ assessments? · 3 files$/ })).toBeVisible();
  await row.getByRole("button", { name: `ZZ Panel A ${RUN}` }).click();
  await expect(page.getByTestId("assessment-panel")).toBeVisible();
  await expect(page.getByTestId("assessment-panel")).toContainText(`ZZ Panel A ${RUN}`);
  await shot(page, "assessment-drawer-from-units");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("assessment-panel")).toHaveCount(0);

  // the student drawer's units: the Assessment column opens the drawer (Assignments tab)
  const enrolment = sql(`select id from public.intake_enrolments where student_id = '${student.student}' and course_id = '${courseId}' order by enrolled_on desc nulls last limit 1`);
  await page.goto(`/admin/students/${student.student}?enrolment=${enrolment}&tab=units`);
  const open = page.getByTestId("unit-assessment-open").first();
  await expect(open).toBeVisible({ timeout: 30_000 });
  await open.click();
  await expect(page.getByTestId("assessment-panel")).toBeVisible();
  await expect(page.getByTestId("qual-assignments").or(page.getByText("No students yet"))).toBeVisible({ timeout: 30_000 });
  await shot(page, "assessment-drawer-from-student");
  await page.getByTestId("assessment-panel-close").click();
  await expect(page.getByTestId("assessment-panel")).toHaveCount(0);
  for (const id of [a, b, c]) sql(`delete from public.asm_assessments where id = '${id}'`);
});
