import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { choose, createAdmin, createEditor, createStudentLogin, signInAsAdmin, signInThroughTheForm, signOutEverywhere, sql } from "./support";

/**
 * STUDENT-SUPPORT-REGISTER (owner 2026-12-25) in the browser, against the LOCAL lab only (made-up people): a student's request, confirming it, linking a second one,
 * the support provided, a note, a correction, follow-up, the exports, closing and reopening, a case raised by staff, and what each person sees.
 */
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one
let admin: { email: string }; let asha: Awaited<ReturnType<typeof createStudentLogin>>; let other: typeof asha; let agency: typeof asha; let editor: { email: string; id: string };
let caseNo = "";
const TAG = Date.now().toString(36).slice(-5).toUpperCase(), SUBJECT = `Behind in class and fees ${TAG}`, SECOND = `One more thing ${TAG}`;
async function enter(page: Page, email: string, to: string): Promise<void> {
  await page.goto("/login"); await signOutEverywhere(page); await signInThroughTheForm(page, email);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  // the student portal shows the privacy notice once, before anything else
  if (page.url().includes("/agency")) { const notice = page.getByRole("button", { name: "I have read this notice" }); await notice.waitFor({ timeout: 5_000 }).catch(() => undefined); if (await notice.isVisible()) { await notice.click(); await expect(notice).toHaveCount(0); } }
  await page.goto(to);
}
/** The lab signs file links with its inside address. */
const labLinks = async (page: Page) => { await page.context().route(/^http:\/\/kong:8000\//, async (route) => { const u = new URL(route.request().url()); await route.fulfill({ response: await route.fetch({ url: E2E_API_URL + u.pathname + u.search }) }); }); };
const picture = async (page: Page, name: string) => { const dir = process.env.E2E_SHOTS_DIR; if (!dir) return; mkdirSync(dir, { recursive: true }); await page.waitForTimeout(600); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };
const REG = "/admin/compliance?tab=registers&reg=support";

test.beforeAll(async () => {
  admin = await createAdmin("ss-admin"); asha = await createStudentLogin("ss-one"); other = await createStudentLogin("ss-two"); agency = await createStudentLogin("ss-agency"); editor = await createEditor("ss-editor");
  sql(`update public.enrollment_students set full_name = 'Asha Example' where id = '${asha.student}'; update public.portal_profiles set full_name = 'Asha Example' where auth_user_id = '${asha.id}'`);
  // both are enrolled (an applicant sees only My applications), and Asha has a payment plan
  const course = `course-e2e-ss-${Date.now()}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status) values ('${course}', '${course}', upper('ES' || right('${course}', 6)), 'E2E Support Course', 'Draft')`);
  for (const s of [asha, other]) {
    const enrolment = sql(`set session_replication_role = replica; with i as (insert into public.course_intakes(course_id, start_date, end_date) values ('${course}', current_date + (random() * 300)::int, current_date + 700) returning id) insert into public.intake_enrolments(intake_id, student_id, status, course_id, enrolled_on) select i.id, '${s.student}', 'active', '${course}', current_date from i returning id`).split("\n").find((x) => /^[0-9a-f-]{36}$/.test(x))!;
    sql(`set session_replication_role = replica; insert into public.student_payment_plans(student_id, intake_enrolment_id, plan_name, status, total_cents, commencement_date) values ('${s.student}', '${enrolment}', 'E2E plan', 'active', 100000, current_date)`);
  }
  sql(`set session_replication_role = replica; update public.agency_memberships m set role = 'agency_admin', student_id = null, agency_id = '${asha.agency}' from public.portal_profiles p where p.id = m.user_id and p.auth_user_id = '${agency.id}'; update public.agencies set status = 'Active' where id = '${asha.agency}'`);
});

test("a student asks for support with both areas and a file; nobody outside Student Support sees it", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL })).newPage(); await labLinks(page);
  await enter(page, asha.email, "/agency/tickets");
  for (const n of [1, 2]) {
    await page.getByRole("button", { name: "New ticket" }).click();
    await choose(page.getByLabel("Type of communication"), "Student Support");
    await expect(page.getByTestId("support-request-form")).toBeVisible();
    await page.getByTestId("request-subject").fill(n === 1 ? SUBJECT : SECOND);
    await page.getByTestId("request-body").fill(n === 1 ? "I missed two weeks and I cannot pay the next instalment on time." : "Can I also have a tutor?");
    await page.getByTestId("request-send").click(); await expect(page.getByText("Choose Academic, Financial Plan or both.")).toBeVisible();
    await page.getByTestId("request-area-academic").check(); if (n === 1) { await page.getByTestId("request-area-financial").check(); await page.getByTestId("request-files").setInputFiles({ name: "letter.txt", mimeType: "text/plain", buffer: Buffer.from("made-up letter") }); }
    if (n === 1) await picture(page, "support-student-form");
    await page.getByTestId("request-send").click(); await expect(page.getByRole("heading", { name: n === 1 ? SUBJECT : SECOND })).toBeVisible({ timeout: 20_000 });
    await page.goto("/agency/tickets");
  }
  await expect(page.getByTestId("my-support")).toHaveCount(0);
  await page.close();
  for (const who of [agency.email, other.email]) {
    const p = await (await browser.newContext({ baseURL })).newPage(); await enter(p, who, "/agency/tickets");
    await expect(p.getByText("No tickets here.")).toBeVisible({ timeout: 20_000 }); await p.close();
  }
  expect(sql(`select count(*) from public.notification_deliveries where support_ticket_id in (select id from public.support_tickets where student_id = '${asha.student}')`)).toBe("0");
});

test("staff confirm the request, link the second one, record the support, export, close and reopen", async ({ page }) => {
  test.setTimeout(240_000); await labLinks(page);
  await signInAsAdmin(page, admin.email); await page.goto(REG);
  await page.getByTestId("support-view-waiting").click();
  const first = page.getByTestId("support-waiting-row").filter({ hasText: SUBJECT });
  await first.getByTestId("support-confirm").click();
  const drawer = page.getByTestId("support-new"); await expect(drawer.getByText("I missed two weeks").first()).toBeVisible();
  await expect(drawer.getByTestId("support-area-academic")).toBeChecked(); await expect(drawer.getByTestId("support-area-financial")).toBeChecked();
  await picture(page, "support-confirm");
  await choose(drawer.getByTestId("case-assigned"), { index: 1 });
  await drawer.getByTestId("support-save").click();
  const box = page.getByTestId("support-case"); await expect(box.getByTestId("support-need")).toContainText("I missed two weeks", { timeout: 20_000 });
  caseNo = (await box.getByRole("heading", { level: 2 }).innerText()).trim(); expect(caseNo).toMatch(/^SUP-\d{6}$/);
  await expect(box.getByTestId("support-close-open")).toHaveCount(0); // nothing recorded yet: the next step is the support itself
  await box.getByRole("button", { name: "Close", exact: true }).click(); await expect(box).toHaveCount(0);
  // the second request: the open case is offered first
  await page.getByTestId("support-waiting-row").filter({ hasText: SECOND }).getByTestId("support-confirm").click();
  await expect(drawer.getByTestId("support-open-case")).toBeChecked(); await expect(drawer.getByText(caseNo)).toBeVisible();
  await drawer.getByTestId("support-save").click(); await expect(box.getByTestId("support-tab-messages")).toContainText("2");
  expect(sql(`select count(*) from public.support_cases where student_id = '${asha.student}'`)).toBe("1");
  // support provided, shared; an internal note; a correction
  await box.getByTestId("support-add").click(); const entry = page.getByTestId("support-entry");
  await expect(entry.getByText("Still needed: what was done")).toBeVisible();
  await entry.getByTestId("support-entry-body").fill("Made a catch-up plan for the two weeks."); await entry.getByTestId("support-files").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("made-up plan") });
  await entry.getByTestId("support-entry-shared").check(); await entry.getByTestId("support-entry-save").click(); await expect(entry).toHaveCount(0, { timeout: 20_000 });
  await box.getByTestId("support-note").click(); await entry.getByTestId("support-entry-body").fill("Sounded worried on the phone."); await entry.getByTestId("support-entry-save").click(); await expect(entry).toHaveCount(0);
  await expect(box.getByTestId("support-entries")).toContainText("Internal note");
  await box.getByTestId("support-entries").locator("li").filter({ hasText: "catch-up plan" }).getByTestId("support-correct").click();
  await entry.getByTestId("support-entry-body").fill("Made a catch-up plan for three weeks."); await expect(entry.getByTestId("support-entry-save")).toBeDisabled();
  await entry.getByTestId("support-entry-reason").fill("It was three weeks"); await entry.getByTestId("support-entry-save").click(); await expect(entry).toHaveCount(0);
  await expect(box.getByText("Show 1 earlier version")).toBeVisible();
  // follow-up today: due at once
  await box.getByTestId("support-change-open").click(); const change = page.getByTestId("support-change"); await expect(change.getByTestId("case-need")).toBeVisible();
  const today = sql("select (now() at time zone 'Australia/Melbourne')::date");
  await change.locator("input[data-testid=case-follow-up], [data-testid=case-follow-up] input, input[type=date]").last().fill(today, { force: true });
  await change.getByTestId("support-change-save").click(); await expect(change).toHaveCount(0); await expect(box.getByText("Follow-up due").first()).toBeVisible();
  await picture(page, "support-case");
  // a reply goes to the student by one email
  await box.getByTestId("support-tab-messages").click(); await picture(page, "support-case-messages");
  await box.getByTestId("support-reply-open").first().click(); await page.getByTestId("support-reply").getByTestId("support-words").fill("We have a plan for you."); await page.getByTestId("support-reply-save").click(); await expect(page.getByTestId("support-reply")).toHaveCount(0, { timeout: 20_000 });
  expect(sql(`select count(*) || '/' || count(*) filter (where recipient_email = '${asha.email}') from public.notification_deliveries where support_ticket_id in (select id from public.support_tickets where student_id = '${asha.student}')`)).toBe("1/1");
  await box.getByTestId("support-tab-history").click(); await expect(box.getByTestId("support-history")).toContainText("It was three weeks"); await picture(page, "support-case-history");
  // the case as a PDF
  const [pdf] = await Promise.all([page.waitForEvent("download"), box.getByTestId("support-case-pdf").click()]); expect(pdf.suggestedFilename()).toContain(caseNo);
  const out = process.env.E2E_SHOTS_DIR; const keep = async (d: typeof pdf, name: string) => { const bytes = readFileSync(await d.path()); if (out) writeFileSync(path.join(out, name), bytes); return bytes; };
  expect((await keep(pdf, "support-case.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
  await box.getByRole("button", { name: "Close", exact: true }).click(); await expect(box).toHaveCount(0);
  // the register, its filters and exports
  await page.getByTestId("support-view-cases").click(); await page.getByTestId("support-status-follow_up_due").click(); await page.getByTestId("support-search").fill(caseNo);
  await expect(page.getByTestId("support-row")).toHaveCount(1); await picture(page, "support-register");
  await page.getByTestId("support-export").click(); const [sheet] = await Promise.all([page.waitForEvent("download"), page.getByTestId("support-export-excel").click()]); expect((await keep(sheet, "support-register.xlsx")).subarray(0, 2).toString()).toBe("PK");
  if (!(await page.getByTestId("support-export-pdf").isVisible())) await page.getByTestId("support-export").click();
  const [list] = await Promise.all([page.waitForEvent("download"), page.getByTestId("support-export-pdf").click()]); expect((await keep(list, "support-register.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
  await page.keyboard.press("Escape");
  expect(sql(`select string_agg(kind || ':' || case_count, ',' order by at) from public.support_case_exports where at > now() - interval '5 minutes' and by_name = (select name from public.cms_users where email = '${admin.email}')`)).toBe("case_pdf:1,excel:1,pdf:1");
  // close with an outcome the student sees; reopen with a reason; close again
  await page.getByTestId("support-row").click(); await box.getByTestId("support-close-open").click(); const words = page.getByTestId("support-close"); await expect(words.getByTestId("support-close-save")).toBeDisabled();
  await words.getByTestId("support-words").fill("Caught up and paid."); await words.getByTestId("support-close-shared").check(); await words.getByTestId("support-close-save").click(); await expect(box.getByTestId("support-outcome")).toContainText("Caught up and paid.", { timeout: 20_000 });
  await box.getByTestId("support-reopen-open").click(); await page.getByTestId("support-reopen").getByTestId("support-words").fill("Needs a tutor too"); await page.getByTestId("support-reopen-save").click(); await expect(box.getByTestId("support-close-open")).toBeVisible({ timeout: 20_000 });
  await box.getByTestId("support-close-open").click(); await words.getByTestId("support-words").fill("Tutor found, all done."); await words.getByTestId("support-close-shared").check(); await words.getByTestId("support-close-save").click(); await expect(box.getByTestId("support-outcome")).toContainText("Tutor found");
});

test("the student sees the shared update and the outcome, not the note; the file opens", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })).newPage(); await labLinks(page);
  await enter(page, asha.email, "/agency/tickets");
  const mine = page.getByTestId("my-support"); await expect(mine).toContainText("Tutor found, all done.", { timeout: 20_000 }); await expect(mine).toContainText("catch-up plan for three weeks"); await expect(mine).toContainText("Finished");
  await expect(page.getByText("worried on the phone")).toHaveCount(0); await expect(mine).not.toContainText("two weeks");
  await picture(page, "support-student-390");
  const [file] = await Promise.all([page.context().waitForEvent("page"), mine.getByRole("button", { name: "plan.txt" }).click()]); await expect.poll(() => file.url()).toContain("plan.txt");
  await page.close();
});

test("a case raised by staff from the profile, and a message of the profile added to it", async ({ page }) => {
  await signInAsAdmin(page, admin.email);
  const conversation = sql(`insert into public.comm_conversations(person_kind, person_ref, display_name) values ('student', '${other.student}', 'E2E Student') returning id`).split("\n")[0];
  sql(`insert into public.comm_messages(conversation_id, direction, channel, body, status, sent_by_name) values ('${conversation}', 'in', 'note', 'Called: cannot keep up with the reading.', 'recorded', 'E2E Admin')`);
  await page.goto(`/admin/students/${other.student}?tab=communications`);
  if (!(await page.getByTestId("student-communications").isVisible().catch(() => false))) await page.getByText("Communications", { exact: true }).first().click();
  await page.getByTestId("student-case-raise").click(); const drawer = page.getByTestId("support-new");
  await drawer.getByTestId("support-area-academic").check(); await drawer.getByTestId("case-need").fill("Needs help with reading"); await drawer.getByTestId("support-save").click();
  const box = page.getByTestId("support-case"); await expect(box.getByTestId("support-need")).toContainText("Needs help with reading", { timeout: 20_000 }); await box.getByRole("button", { name: "Close", exact: true }).click(); await expect(box).toHaveCount(0);
  await expect(page.getByTestId("student-case")).toHaveCount(1); await picture(page, "support-profile");
  await page.getByTestId("comms-item").filter({ hasText: "Note" }).first().click(); await page.getByTestId("add-to-support").click();
  await expect(drawer.getByTestId("support-open-case")).toBeChecked(); await drawer.getByTestId("support-save").click(); await expect(box.getByTestId("support-tab-messages")).toContainText("1", { timeout: 20_000 });
  expect(sql(`select count(*) from public.support_cases where student_id = '${other.student}'`)).toBe("1");
});

test("staff without the permission do not open the register; with it they do", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await enter(page, editor.email, REG); await expect(page.getByTestId("support-register")).toHaveCount(0); await page.waitForTimeout(1500); await expect(page.getByTestId("support-register")).toHaveCount(0);
  sql(`insert into public.cms_permissions(user_id, permission) values ('${editor.id}', 'compliance.student_support')`);
  await page.goto(REG); await expect(page.getByTestId("support-register")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("support-status-").click(); await page.getByTestId("support-search").fill(caseNo); await expect(page.getByTestId("support-row")).toHaveCount(1); await page.close();
});
