import { expect, test, type Locator } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { E2E_API_URL, E2E_ANON_KEY, E2E_MAIL_URL, E2E_PORT, E2E_SERVICE_KEY } from "./env";
import { PASSWORD, PDF, createAdmin, createAuthUser, createStudentLogin, domSnapshot, hrMails, latestLink, linkToken, markStudentDocumentRead, offerPdf, pdfFor, person, playAddressSearch, resetRateLimits, shot, signInThroughTheForm, signOutEverywhere, signedInClient, sql, choose, selectOf } from "./support";
import { courses } from "../src/data/courses";

// Existing flows must behave exactly as before: student registration, agent registration, and the admin staff invitation.
test.describe.configure({ mode: "serial" });
test.beforeAll(() => {
  resetRateLimits();
  // COURSE-END-DATE: a course without a number of weeks cannot be offered or enrolled: made-up courses are 52 weeks unless they say otherwise.
  sql("alter table public.cms_courses alter column duration set default '52 weeks'");
});

test("student registration still works and opens the application wizard", async ({ page }) => {
  const student = person("reg-student");
  await page.goto("/login?mode=enroll&as=student");
  await expect(page.getByRole("radio", { name: /Student/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Student");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  // Same records as before: a student on record, a login, and no staff data.
  expect(sql(`select count(*) from public.enrollment_students where lower(email) = '${student.email}'`)).toBe("1");
  expect(sql(`select count(*) from auth.users where lower(email) = '${student.email}'`)).toBe("1");
  expect(sql(`select count(*) from hr.staff_profiles where email = '${student.email}'`)).toBe("0");
});

test("the Enroll now choices: Student and Agent unchanged, Staff now needs approval", async ({ page }) => {
  await page.goto("/login?mode=enroll");
  await expect(page.getByRole("heading", { name: "Who are you enrolling as?" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Agency/ })).toContainText("Needs approval");
  await expect(page.getByRole("radio", { name: /Staff/ })).toContainText("Needs approval");
  await expect(page.getByRole("radio", { name: /Student/ })).not.toContainText("Needs approval");
  await expect(page.getByRole("radio", { name: /Staff/ })).not.toContainText("Invite only");
  // Agent step 2 is still the business (ABN) step.
  await page.getByRole("radio", { name: /Agency/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/ABN/i).first()).toBeVisible();
});

/** A checksum-valid ABN nobody has registered yet (the ATO weighting: subtract 1 from the first digit, weights 10,1,3,5,7,9,11,13,15,17,19, sum divisible by 89). */
function freshAbn(): string {
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  for (;;) {
    const digits = Array.from({ length: 11 }, () => Math.floor(Math.random() * 10));
    digits[0] = 1 + Math.floor(Math.random() * 9);
    const sum = digits.reduce((total, d, i) => total + (i === 0 ? d - 1 : d) * weights[i], 0);
    if (sum % 89 === 0) return digits.join("");
  }
}

test("agent registration still creates an inactive business awaiting review, with its invitation", async () => {
  const agent = person("reg-agent");
  const abn = freshAbn();
  const response = await fetch(`${E2E_API_URL}/functions/v1/portal-self-register`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: E2E_ANON_KEY },
    body: JSON.stringify({ action: "register", kind: "agent", email: agent.email, contactName: "Agent Contact", abn, businessName: `E2E Agency ${agent.email.slice(10, 16)}`, phone: agent.local, agreed: true, redirectTo: `http://127.0.0.1:${E2E_PORT}/reset-password` }),
  });
  const body = await response.json() as Record<string, unknown>;
  expect(response.status, JSON.stringify(body)).toBe(200);
  expect(body.ok).toBe(true);
  expect(sql(`select status || '/' || (registration_requested_at is not null)::text from public.agencies where registration_number = '${abn}' order by created_at desc limit 1`)).toBe("Inactive/true");
  expect(sql(`select role from public.agency_invitations where email = '${agent.email}'`)).toBe("agency_admin");
  expect(sql(`select count(*) from hr.staff_profiles where email = '${agent.email}'`)).toBe("0");
});

test("the admin staff invitation still works: invite, mail, sign in", async ({ page }) => {
  const admin = await createAdmin("inviter");
  const client = await signedInClient(admin.email);
  const invitee = person("invited");
  const { data, error } = await client.functions.invoke("cms-admin-users", { body: { action: "invite", email: invitee.email, name: "Invited Person", role: "Editor", redirectTo: `http://127.0.0.1:${E2E_PORT}/reset-password` } });
  expect(error).toBeNull();
  expect(data.ok).toBe(true);
  expect(sql(`select role || '/' || status from public.cms_users where lower(email) = '${invitee.email}'`)).toBe("Editor/Active");
  const mail = await (await fetch(`${E2E_MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${invitee.email}`)}`)).json() as { total: number };
  expect(mail.total).toBeGreaterThan(0);
  // The invitee opens the emailed link, sets a password on the existing reset page, then signs in to the CMS.
  await page.goto(await latestLink(invitee.email));
  await expect(page.getByRole("heading", { name: "Set your password" })).toBeVisible();
  await page.locator('input[type="password"]').nth(0).fill(PASSWORD);
  await page.locator('input[type="password"]').nth(1).fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole("heading", { name: "Password saved" })).toBeVisible();
  sql(`update public.cms_users set must_change_password = false where lower(email) = '${invitee.email}'`);
  await signInThroughTheForm(page, invitee.email);
  await expect(page).toHaveURL(/\/admin/);
  // Invited staff never appear in, or get, a staff (hr) record.
  expect(sql(`select count(*) from hr.staff_profiles where email = '${invitee.email}'`)).toBe("0");
});

// The student "Add New Form" document wizard shares its shell, stepper, upload step, phone field and emergency contact with the
// staff onboarding wizard (src/components/shared/wizard). With E2E_SHOTS_DIR set, this walk saves screenshots and the dialog's
// markup at fixed points, so a run before a change and a run after it can be compared. No reader is called: the browser's request
// to portal-document-extract is answered here and each reading is recorded in the lab database.
// BULK-DOCUMENTS (owner 2026-11-28): "upload all the documents at once" -> only the missing ones -> the one page of cards.
test("bulk documents: all files at once, each scanned and attached to its document (no type to choose), only the missing one asked again, then the card view", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("bulk-student");
  await page.route("**/functions/v1/portal-document-extract", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Student");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  // BULK-ONLY (2026-12-18): documents open on Upload all documents (no choice of mode); the privacy notice is read first.
  const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
  const notice = page.getByRole("button", { name: "I have read this notice" });
  await expect(notice.or(wizard.getByTestId("bulk-documents")).first()).toBeVisible({ timeout: 30_000 });
  if (await notice.isVisible()) await notice.click();
  await expect(wizard.getByTestId("bulk-documents")).toBeVisible();
  // The names say nothing: each file is scanned (document-classify) and attached to its document, with no type to choose.
  const files = [
    { name: `scan-a-${student.local}.pdf`, cat: "Academic" }, { name: `scan-b-${student.local}.pdf`, cat: "Visa" },
    { name: `scan-c-${student.local}.pdf`, cat: "Passport" }, { name: `scan-d-${student.local}.pdf`, cat: "Health Insurance" },
  ];
  await wizard.getByTestId("bulk-files").setInputFiles(files.map((f) => ({ name: f.name, mimeType: "application/pdf", buffer: pdfFor(f.cat) })));
  await expect(wizard.getByTestId("bulk-staged")).toContainText(/Scanning|not attached/);
  await page.screenshot({ path: "test-results/bulk-staged.png" });
  await expect.poll(() => sql(`select string_agg(d.category, ',' order by d.category) from public.enrollment_application_documents d where d.filename like 'scan-%-${student.local}.pdf' and d.is_current`), { timeout: 60_000 }).toBe("Academic,Passport,Visa");
  // The health insurance file is not one the application asks for: it is shown, not attached.
  await expect(wizard.getByTestId("bulk-staged")).toContainText("Not one of the documents this application needs");
  await expect(wizard.getByTestId("bulk-rescan-0")).toHaveCount(0);
  const passportFile = files[2];
  const applicationId = sql(`select application_id from public.enrollment_application_documents where filename = '${passportFile.name}' order by created_at desc limit 1`);
  markStudentDocumentRead(applicationId, "Passport", { first_name: "BULK", last_name: "STUDENT", dob: "1999-04-05", passport_number: "PB1234567", passport_expiry: "2034-01-01", nationality: "India" });
  markStudentDocumentRead(applicationId, "Visa", { visa_subclass: "500", visa_grant_number: "0012345678901", visa_stay_until: "2034-01-01" });
  markStudentDocumentRead(applicationId, "Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" });
  // Only the English result is still needed; Continue waits for it and the residency answer.
  await expect(page.getByTestId("bulk-continue")).toBeDisabled();
  await wizard.getByRole("group", { name: /Australian permanent resident/ }).getByText("No", { exact: true }).click({ timeout: 30_000 });
  await expect(wizard.getByTestId("bulk-item-english")).toHaveAttribute("data-state", "missing", { timeout: 30_000 });
  for (const id of ["passport", "visa", "academic"]) await expect(wizard.getByTestId(`bulk-item-${id}`)).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  await expect(wizard.getByTestId("bulk-item-licence")).toHaveAttribute("data-state", "optional");
  await expect(page.getByTestId("bulk-continue")).toBeDisabled();
  await page.screenshot({ path: "test-results/bulk-missing.png" });
  await wizard.getByTestId("bulk-missing-english").setInputFiles({ name: `results-${student.local}.pdf`, mimeType: "application/pdf", buffer: pdfFor("English") });
  await expect.poll(() => sql(`select count(*) from public.enrollment_application_documents where application_id = '${applicationId}' and category = 'English Test' and is_current`), { timeout: 60_000 }).toBe("1");
  markStudentDocumentRead(applicationId, "English Test", { english_type: "IELTS Academic", english_score: "7.0", english_date: "2025-03-01" });
  // The wizard now goes on to the questions by itself once every document is in (no Continue to press).
  // DRAFT-WIZARD-ONLY (owner 2026-12-08, replaces the card view after the bulk upload): the same wizard goes on to the questions.
  await expect(wizard.getByText("Personal details", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("one-page-cards")).toHaveCount(0);
  expect(sql(`select (a.data->'wizard'->>'bulkDone') || '/' || (s.details->>'holds_visa') || '/' || (s.details->>'english_pathway') from public.enrollment_applications a
    join public.enrollment_students s on s.id = a.student_id where a.id = '${applicationId}'`)).toBe("true/Yes/English test");
  await page.screenshot({ path: "test-results/bulk-wizard-next.png", fullPage: true });
  // APPLICATION-PHONE-REQUIRED (owner 2026-12-10): nothing gave this student a number yet, so Personal details asks "Mobile (or phone) *";
  // Next without one is refused under the field; a landline is accepted (any phone type, the shared phone field).
  await expect(wizard.locator('label[for="wizard-mobile"]')).toContainText("Mobile (or phone)");
  await expect(wizard.locator("#wizard-mobile")).toBeVisible();
  await wizard.getByRole("button", { name: /^Next/ }).click();
  await expect(wizard.getByText("Enter the student's mobile (or phone) number.")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "test-results/phone-required-personal.png", fullPage: true });
  await wizard.locator("#wizard-mobile").fill("03 9125 1661");
  await wizard.getByRole("button", { name: /^Next/ }).click();
  await expect(wizard.getByText("Enter the student's mobile (or phone) number.")).toHaveCount(0, { timeout: 15_000 });
  await expect(wizard.locator("#wizard-mobile-error")).toHaveCount(0);
});

// DOCUMENT-FINDER (owner 2026-11-28): the student gives first and last name at sign-up; on the bulk screen "Find my documents" asks
// for consent, then a folder (the browser's own folder picker: here a stand-in folder), searches it with its sub-folders on the device
// and attaches only the student's own documents (a sibling's passport in the same folder is left out).
test("find my documents: consent, one folder searched with its sub-folders, only the student's own documents attached", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("finder-student");
  await page.route("**/functions/v1/portal-document-extract", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  const doc = (category: string, holder: string) => `%PDF-1.4\n%lab-category:${category}\n%lab-holder:${holder}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`;
  const folder = {
    files: [
      { name: `IMG_2041-${student.local}.pdf`, body: doc("Passport", "Asha Finder") },
      { name: `scan_${student.local}.pdf`, body: doc("Passport", "Ravi Finder") },
      { name: `holiday-${student.local}.pdf`, body: doc("Other", "Asha Finder") },
    ],
    sub: { name: "Uni stuff", files: [
      { name: `doc1-${student.local}.pdf`, body: doc("Academic", "Asha Finder") },
      { name: `grant-${student.local}.pdf`, body: doc("Australian Visa", "Asha Finder") },
    ] },
  };
  // The browser's folder picker cannot be clicked by a test: a stand-in returns this folder (the same calls the real one answers).
  await page.addInitScript((tree) => {
    const fileOf = (f: { name: string; body: string }) => ({ kind: "file", name: f.name, getFile: async () => new File([f.body], f.name, { type: "application/pdf", lastModified: Date.now() }) });
    const dirOf = (name: string, files: Array<{ name: string; body: string }>, sub?: { name: string; files: Array<{ name: string; body: string }> }) => ({
      kind: "directory", name,
      async *values() { for (const f of files) yield fileOf(f); if (sub) yield dirOf(sub.name, sub.files); },
    });
    (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => dirOf("Downloads", tree.files, tree.sub);
  }, folder);
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Finder");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  expect(sql(`select coalesce(details->>'first_name', '') || ' ' || coalesce(details->>'last_name', '') from public.enrollment_students where lower(email) = '${student.email}'`)).toBe("Asha Finder");
  const wizard = page.getByRole("dialog");
  // DOCS-ONE-PAGE: the documents open on the all-at-once page (no choice screen).
  await wizard.getByTestId("bulk-find").click();
  await expect(wizard.getByTestId("bulk-find-consent")).toContainText("Asha Finder");
  await page.screenshot({ path: "test-results/finder-consent.png" });
  await wizard.getByTestId("bulk-find-allow").click();
  await expect.poll(() => sql(`select string_agg(category, ',' order by category) from public.enrollment_application_documents where filename like '%-${student.local}.pdf' and is_current`), { timeout: 90_000 }).toBe("Academic,Passport,Visa");
  expect(sql(`select filename from public.enrollment_application_documents where category = 'Passport' and filename like '%${student.local}.pdf' and is_current`)).toBe(`IMG_2041-${student.local}.pdf`);
  await expect(wizard.getByTestId("bulk-find-result")).toContainText("Found and attached");
  await expect(wizard.getByTestId("bulk-find-result")).toContainText("1 document of someone else was left out");
  await page.screenshot({ path: "test-results/finder-result.png" });
});

// DOCUMENT-FINDER cloud sources: a source the student allows (here Dropbox, whose own window is a stand-in) hands over the chosen
// files; they are scanned and attached like any others, and someone else's document is not attached.
test("find my documents from a cloud source: the chosen files are scanned and attached, someone else's is not", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("cloud-student");
  await page.route("**/functions/v1/portal-document-extract", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  const doc = (category: string, holder: string) => `%PDF-1.4\n%lab-category:${category}\n%lab-holder:${holder}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`;
  const chosen = [
    { name: `p-${student.local}.pdf`, link: `data:application/pdf;base64,${Buffer.from(doc("Passport", "Cleo Cloud")).toString("base64")}` },
    { name: `e-${student.local}.pdf`, link: `data:application/pdf;base64,${Buffer.from(doc("English Evidence", "Cleo Cloud")).toString("base64")}` },
    { name: `x-${student.local}.pdf`, link: `data:application/pdf;base64,${Buffer.from(doc("Academic", "Max Other")).toString("base64")}` },
  ];
  await page.addInitScript((files) => {
    (window as unknown as { Dropbox: unknown }).Dropbox = { choose: (o: { success: (f: unknown) => void }) => setTimeout(() => o.success(files), 50) };
  }, chosen);
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Cleo");
  await page.getByTestId("enrol-last-name").fill("Cloud");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  const wizard = page.getByRole("dialog");
  // DOCS-ONE-PAGE: the documents open on the all-at-once page (no choice screen).
  await wizard.getByTestId("bulk-find").click();
  await expect(wizard.getByTestId("bulk-find-sources")).toContainText("Dropbox");
  await page.screenshot({ path: "test-results/finder-sources.png" });
  await wizard.getByTestId("bulk-find-dropbox").click();
  await expect.poll(() => sql(`select string_agg(category, ',' order by category) from public.enrollment_application_documents where filename like '%-${student.local}.pdf' and is_current`), { timeout: 90_000 }).toBe("English Test,Passport");
  await expect(wizard.getByTestId("bulk-staged")).toContainText("someone else's document");
});

// STUDENT-INVITE-DOCUMENTS (owner 2026-11-28): an application the agent sent to the student with documents still missing opens on the
// documents step (all at once / one at a time / Find my documents), not straight on the one page of cards.
test("a student opening an application sent to them with documents missing gets the documents choice first", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("invite-docs");
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Ines");
  await page.getByTestId("enrol-last-name").fill("Vite");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.getByRole("dialog").getByTestId("bulk-documents")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = '${student.email}' order by a.created_at desc limit 1`);
  // As if the agent had prepared it (the student's details on it) and sent it to the student, without documents.
  sql(`update public.enrollment_applications set data = jsonb_set(coalesce(data, '{}'::jsonb), '{values,first_name}', '"Ines"') where id = '${applicationId}';
    insert into skyline_private.application_handoffs(application_id, state, sent_at) values ('${applicationId}', 'with_student', now())
    on conflict (application_id) do update set state = 'with_student', sent_at = now()`);
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.includes("wizard")) localStorage.removeItem(key); });
  await page.goto(`/agency/applications/${applicationId}`);
  await expect(page.getByRole("dialog").getByTestId("bulk-documents")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/invite-docs-choice.png" });
  await expect(page.getByRole("dialog").getByTestId("bulk-find")).toBeVisible();
});

// DOCS-ONE-PAGE (owner 2026-12-25): there is no "one document at a time" start any more (each card on the all-at-once page uploads its
// own document); this walk of the one-at-a-time screens waits to be rewritten for the cards.
test.fixme("the student document wizard: upload, reading, emergency contact and the phone rules look and behave as before", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("wizard-student");
  await page.route("**/functions/v1/portal-document-extract", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Student");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const wizard = page.getByRole("dialog");
  const next = wizard.getByRole("button", { name: "Next" });
  // BULK-DOCUMENTS: the documents start with the choice; this walk is the one-at-a-time path.
  await wizard.getByTestId("doc-mode-steps").click();
  await expect(wizard.getByText("Upload file")).toBeVisible();
  await shot(page, "student-wizard-upload");
  await domSnapshot(page, '[role="dialog"]', "student-wizard-upload");

  let applicationId = "";
  const upload = async (category: string, file: string, read: Record<string, string>) => {
    // The next screen is shown (nothing uploaded on it yet) before its file is chosen.
    await expect(wizard.getByText("Ready for review")).toHaveCount(0);
    await wizard.locator('input[type="file"]').first().setInputFiles({ name: file, mimeType: "application/pdf", buffer: pdfFor(category === "English Test" ? "English" : category) });
    await expect.poll(() => sql(`select count(*) from public.enrollment_application_documents where filename = '${file}' and category = '${category}' and is_current`)).not.toBe("0");
    applicationId ||= sql(`select application_id from public.enrollment_application_documents where filename = '${file}' order by created_at desc limit 1`);
    // While it is read: the shared reading panel (the same one as the application form).
    await expect(wizard.getByTestId("document-reading")).toBeVisible();
    await expect(wizard.getByTestId("document-reading")).toContainText("Reading your document");
    markStudentDocumentRead(applicationId, category, read);
    await expect(wizard.getByText("Ready for review")).toBeVisible();
    await expect(wizard.getByTestId("document-reading")).toHaveCount(0);
  };
  await upload("Passport", `passport-${student.local}.pdf`, { first_name: "WIZARD", last_name: "STUDENT", dob: "1999-04-05", passport_number: "PA1234567", passport_expiry: "2034-01-01", nationality: "India" });
  await expect(page.getByText(/We filled 6 fields from your passport\. Please review\./)).toBeVisible();
  await wizard.getByRole("group", { name: /Australian permanent resident/ }).getByText("No", { exact: true }).click();
  await expect(next).toBeEnabled();
  await shot(page, "student-wizard-uploaded");
  await next.click();
  await expect(wizard.getByText("Required. Upload the visa grant notice or VEVO record.")).toBeVisible();
  await upload("Visa", `visa-${student.local}.pdf`, { visa_subclass: "500", visa_grant_number: "0012345678901", visa_stay_until: "2034-01-01" });
  await next.click();
  await upload("English Test", `english-${student.local}.pdf`, { english_type: "IELTS Academic", english_score: "7.0" });
  await next.click();
  await upload("Academic", `academic-${student.local}.pdf`, { academic_institution: "Example University", academic_qualification: "Bachelor of Science" });
  await next.click();
  await wizard.getByRole("button", { name: "Continue without licence" }).click();
  await wizard.locator("#wizard-language_other").fill("Hindi");
  await next.click();
  await wizard.locator("#wizard-usi_number").fill("ABC234DEF5");
  await next.click();

  // Emergency contact: the same fields, messages and phone rules as the staff wizard.
  await expect(wizard.locator("#wizard-ec_name")).toBeVisible();
  await shot(page, "student-wizard-emergency");
  await domSnapshot(page, '[role="dialog"]', "student-wizard-emergency");
  await next.click();
  await expect(wizard.getByText("Enter the emergency contact's name.")).toBeVisible();
  await expect(wizard.getByText("Enter the emergency contact's phone number.")).toBeVisible();
  await expect(wizard.getByText("Enter how they are related to the student.")).toBeVisible();
  await shot(page, "student-wizard-emergency-required");
  await domSnapshot(page, '[role="dialog"]', "student-wizard-emergency-required");
  await wizard.locator("#wizard-ec_name").fill("Em Contact");
  await wizard.locator("#wizard-ec_relationship-pick").selectOption("Brother");
  await wizard.locator("#wizard-ec_phone").fill("0412");
  await wizard.locator("#wizard-ec_phone").blur();
  await next.click();
  await expect(wizard.getByText("Enter a valid phone number, e.g. 0412 345 678, or include the country code, e.g. +91 98765 43210.").first()).toBeVisible();
  await shot(page, "student-wizard-emergency-phone");
  await domSnapshot(page, '[role="dialog"]', "student-wizard-emergency-phone");
  await wizard.locator("#wizard-ec_phone").fill("0422333444");
  await next.click();
  await expect(wizard.locator("#wizard-course")).toBeVisible();
  // A valid number passes: the wizard moved on to the course screen.

  // Finish into the full form, then a document on it: Replace uploads the new file, the shared reading panel shows while it is
  // read, then the compact row, the filled fields and a toast; the old file goes only once the new one is in.
  await choose(wizard.locator("#wizard-course"), { index: 1 });
  const intake = selectOf(wizard.locator("#wizard-preferred_intake"));
  await expect(intake).toBeEnabled();
  await expect.poll(async () => (await intake.locator("option").count())).toBeGreaterThan(1);
  await choose(intake, { index: 1 });
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByTestId("form-step-nav")).toBeVisible({ timeout: 30_000 });
  // The drawer lists each stage with its steps nested underneath; a step is one click away.
  await page.getByRole("button", { name: "All steps" }).click();
  await page.getByRole("dialog", { name: "All steps" }).getByRole("button", { name: /^English Test/ }).click();
  await expect(page).toHaveURL(/[?&]stage=3/);
  const step = page.locator('[data-section="english-test"]');
  await expect(step).toHaveAttribute("data-expanded", "true");
  await expect(step.getByText(`english-${student.local}.pdf`)).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await step.getByRole("button", { name: /^Replace / }).click();
  // Different bytes: an identical file is the same document (uploads are matched by checksum), and Replace then keeps it.
  await (await chooser).setFiles({ name: `english-new-${student.local}.pdf`, mimeType: "application/pdf", buffer: Buffer.concat([pdfFor("English"), Buffer.from("%newer result\n")]) });
  await expect(step.getByTestId("document-reading")).toBeVisible();
  await expect.poll(() => sql(`select count(*) from public.enrollment_application_documents where filename = 'english-new-${student.local}.pdf' and is_current`)).toBe("1");
  await shot(page, "student-form-document-reading");
  markStudentDocumentRead(applicationId, "English Test", { english_type: "IELTS Academic", english_score: "7.5", english_date: "2025-03-01" });
  await expect(page.getByText(/We filled \d+ fields? from your English test result\. Please review\./)).toBeVisible({ timeout: 30_000 });
  await expect(step.getByTestId("document-reading")).toHaveCount(0);
  await expect.poll(() => sql(`select string_agg(filename, ',') from public.enrollment_application_documents where application_id = '${applicationId}' and category = 'English Test' and is_current`)).toBe(`english-new-${student.local}.pdf`);
  // The read completed the step: it closes to one line with its answers, and Edit opens it again (one compact row is left).
  await expect(step).toHaveAttribute("data-expanded", "false");
  await expect(step).toContainText("IELTS Academic, 7.5");
  await shot(page, "student-form-document-read");
  await step.getByRole("button", { name: /Edit English Test/ }).click();
  await expect(step).toHaveAttribute("data-expanded", "true");
  await expect(step.getByText(`english-new-${student.local}.pdf`, { exact: true })).toBeVisible();
  await expect(step.getByText("Ready for review")).toHaveCount(1);
});

test("the enrolment wizard's intake follows the course: only open intakes from the database, cleared on a course change, a tampered pair refused (INT-01)", async ({ page }) => {
  test.setTimeout(300_000);
  const student = person("intake-student");
  // Four published courses (lab fixtures, without their AVETMISS import), set to this run's intakes before the form opens, since it only
  // offers courses with an open intake: A (one that has started, the next one, a later one, one switched off, and a VoE one), B (its own
  // next intake), C (only a switched-off intake) and D (no intake at all).
  const [courseA, courseB, courseC, courseD] = ["e2e-int01-a", "e2e-int01-b", "e2e-int01-c", "e2e-int01-d"];
  const [labelA, labelB, labelC, labelD] = ["E2IA - E2IA intake course", "E2IB - E2IB intake course", "E2IC - E2IC closed course", "E2ID - E2ID no intakes"];
  const courseRows = [[courseA, labelA], [courseB, labelB], [courseC, labelC], [courseD, labelD]]
    .map(([id, label]) => `('${id}', '${id}', '${label.split(" - ")[0]}', '${label.split(" - ")[1]}', 'Published')`).join(", ");
  sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status) values ${courseRows} on conflict (id) do update set name = excluded.name, status = 'Published';
    set session_replication_role = origin;
    update public.course_intakes set is_active = false where course_id in ('${courseA}', '${courseB}', '${courseC}');
    insert into public.course_intakes(course_id, start_date, label, study_load, is_active)
      select v.c, current_date + v.d, v.l, v.s, false from (values ('${courseA}', -5, 'INT started', 'coe'), ('${courseA}', 12, 'INT next', 'coe'), ('${courseA}', 20, 'INT off', 'coe'), ('${courseA}', 45, 'INT later', 'coe'),
        ('${courseA}', 13, 'INT voe', 'voe'), ('${courseB}', 30, 'INT next', 'coe'), ('${courseC}', 30, 'INT off', 'coe')) v(c, d, l, s)
      where not exists (select 1 from public.course_intakes i where i.course_id = v.c and i.label = v.l and i.start_date = current_date + v.d);
    update public.course_intakes set is_active = true where course_id in ('${courseA}', '${courseB}') and label like 'INT %' and label <> 'INT off'
      and start_date - current_date in (-5, 12, 13, 30, 45);`);
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Student");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = lower('${student.email}') order by a.created_at desc limit 1`);
  // The four documents as the upload function records them (Storage object, the checked-category receipt naming the passport, the row, what was read).
  const docs: Array<[string, Record<string, string>]> = [["Passport", { first_name: "INTAKE", last_name: "STUDENT", dob: "1999-04-05", passport_number: "PI1234567", passport_expiry: "2034-01-01", nationality: "India" }],
    ["Visa", { visa_subclass: "500", visa_grant_number: "0012345678902", visa_stay_until: "2034-01-01" }], ["English Test", { english_type: "IELTS Academic", english_score: "7.0" }],
    ["Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" }]];
  for (const [category, read] of docs) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename) values ('${applicationId}', '${category}', '${path}', '${category}.pdf');`);
    markStudentDocumentRead(applicationId, category, read);
  }
  await page.reload();
  const resume = page.getByRole("button", { name: /Continue my application|Resume|Open the wizard|Continue/ }).first();
  if (!(await page.locator("#wizard-title").isVisible()) && await resume.isVisible()) await resume.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
  const next = wizard.getByTestId("wizard-next");
  await answerDocumentsStep(wizard, student.email, `04${String(Date.now()).slice(-8)}`);
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByText("Personal details", { exact: true }).first().or(wizard.getByText("Address in Australia", { exact: true }).first())).toBeVisible({ timeout: 30_000 });
  await wizard.getByRole("list", { name: "Progress" }).getByRole("button", { name: "Course" }).click();
  await expect(wizard.locator("#wizard-course")).toBeVisible();

  // INT-01: the intake follows the course and lists only the course's open intakes, from the database. No course yet: nothing to pick.
  const intake = selectOf(wizard.locator("#wizard-preferred_intake"));
  await expect(intake).toBeDisabled();
  await expect(intake.locator("option").first()).toHaveText("Choose the course first");
  // Only the courses with an open intake are offered: not C (its only intake is switched off), nor D (none published). The database gives
  // start months only for a course without any intake (D), never for one whose intakes are closed (C).
  await expect.poll(async () => (await wizard.locator("#wizard-course + select option").allTextContents()).filter((l) => /^E2I[ABCD] - /.test(l)).sort()).toEqual([labelA, labelB]);
  const months = sql(`select string_agg(x->>'display', '|' order by n) from jsonb_array_elements(public.course_intakes_open('${courseD}')) with ordinality e(x, n)`).split("|");
  expect(months).toHaveLength(12);
  expect(sql(`select string_agg(to_char(date_trunc('month', public.course_intake_today()) + make_interval(months => n), 'FMMonth YYYY'), '|' order by n) from generate_series(1, 12) n`).split("|")).toEqual(months);
  expect(sql(`select public.course_intakes_open('${courseC}')::text`)).toBe("[]");
  // Course A: a student visa holder studies on a CoE (VoE cannot be picked), and the starts are the database's: the next CoE intake, not the
  // one that has started, the one switched off, the VoE one or the one after next.
  const startsOf = (course: string) => sql(`select string_agg(to_char((x->>'joinDate')::date, 'FMDD Mon YYYY'), '|' order by x->>'joinDate') from jsonb_array_elements(public.course_join_options('${course}')) x where x->>'studyLoad' = 'coe'`).split("|");
  const dayText = (offset: number) => sql(`select to_char(current_date + ${offset}, 'FMDD Mon YYYY')`);
  const starts = wizard.getByTestId("intake-start-option");
  const shownStarts = async () => (await starts.locator("span.font-semibold").allTextContents()).map((s) => s.trim());
  expect(startsOf(courseA)).toEqual([dayText(12)]);
  await choose(wizard.locator("#wizard-course"), labelA);
  await expect(wizard.getByTestId("intake-load").getByRole("radio", { name: /CoE intake/ })).toHaveAttribute("aria-checked", "true", { timeout: 30_000 });
  await expect(wizard.getByTestId("intake-load").getByRole("radio", { name: /VoE intake/ })).toBeDisabled();
  await expect.poll(shownStarts).toEqual(startsOf(courseA));
  await starts.first().locator("input").check();
  await expect(starts.first().locator("input")).toBeChecked();
  await shot(page, "student-wizard-intake-chosen");
  // Another course: its own start, and the one picked for course A is gone; Next asks for the intake again.
  await choose(wizard.locator("#wizard-course"), labelB);
  expect(startsOf(courseB)).toEqual([dayText(30)]);
  await expect.poll(shownStarts).toEqual(startsOf(courseB));
  await expect(starts.first().locator("input")).not.toBeChecked();
  await next.click();
  await expect(wizard.getByText("Choose the intake.").first()).toBeVisible();
  await expect(wizard.locator("#wizard-course")).toBeVisible();
  await shot(page, "student-wizard-intake-cleared");
  await starts.first().locator("input").check();
  await next.click();
  await expect(wizard.getByRole("heading", { name: "Study details" })).toBeVisible({ timeout: 30_000 });
  const saved = () => sql(`select c.course_id || '|' || i.course_id || '|' || i.label || '|' || i.start_date || '|' || (a.intake = public.course_intake_display(i)) from public.enrollment_application_courses c
    join public.enrollment_applications a on a.id = c.application_id join public.course_intakes i on i.id = c.intake_id where a.id = '${applicationId}'`);
  const pair = `${courseB}|${courseB}|INT next|${sql("select current_date + 30")}|true`;
  await expect.poll(saved).toBe(pair);
  // The server never trusts the pair: course B with an intake of course A is refused, whatever the page sends.
  const client = await signedInClient(student.email);
  const version = Number(sql(`select draft_version from public.enrollment_applications where id = '${applicationId}'`));
  const tampered = await client.rpc("portal_save_draft_v2", { p_application_id: applicationId, p_expected_version: version,
    p_patch: { courses: [{ courseId: courseB, code: "E2IB", title: "E2IB intake course", intakeId: sql(`select id from public.course_intakes where course_id = '${courseA}' and label = 'INT next' and is_active`) }] } });
  expect(tampered.error?.message).toBe("This intake is not open for the chosen course. Choose the course again and pick one of its intakes.");
  expect(saved()).toBe(pair);

  // The full form (one page of cards, no stages since DRAFT-WIZARD-ONLY / ONE-PAGE): an application sent to the student opens on it.
  sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at) values ('${applicationId}', 'with_student', now())
    on conflict (application_id) do update set state = 'with_student', sent_at = now()`);
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.includes("wizard")) localStorage.removeItem(key); });
  await page.goto(`/agency/applications/${applicationId}`);
  const notice = page.getByRole("button", { name: "I have read this notice" });
  await notice.waitFor({ timeout: 15_000 }).then(() => notice.click(), () => undefined);
  const cards = page.getByTestId("application-cards");
  await expect(cards).toBeVisible({ timeout: 30_000 });
  const card = (title: string) => cards.getByTestId("application-card").filter({ has: page.getByRole("heading", { name: new RegExp(`${title}$`) }) }); // the heading starts with its complete / needs details icon
  const back = page.getByRole("button", { name: "Back to the application" });
  // Every part is a card with what it still needs; the stages and their drawer are not shown.
  for (const title of ["Personal Details & Passport", "Address", "Emergency Contact", "Australian Visa", "English Test", "Academic Documents", "Course Information", "Student Declaration"]) await expect(card(title)).toHaveCount(1);
  await expect(card("Address").getByLabel("needs details", { exact: true })).toBeVisible();
  await expect(card("Address")).toContainText("Street Address");
  // The course and intake chosen in the wizard are on their card, with nothing to fix.
  await expect(card("Course Information").getByLabel("complete", { exact: true })).toBeVisible();
  await expect(card("Course Information")).toContainText(labelB);
  await expect(card("Course Information")).toContainText(sql(`select intake from public.enrollment_applications where id = '${applicationId}'`));
  await expect(page.getByRole("button", { name: "All steps" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Stages" })).toBeHidden();
  // Any part, any time: Edit opens only that part and the address follows; Back returns to the cards.
  await card("Australian Visa").getByTestId("card-edit").click();
  await expect(page).toHaveURL(/#australian-visa$/);
  await expect(page.locator('[data-section="australian-visa"]')).toBeVisible();
  await expect(page.locator('[data-section="student-declaration"]')).toBeHidden();
  await back.click();
  await card("Address").getByTestId("card-edit").click();
  await expect(page).toHaveURL(/#address$/);
  const address = page.locator('[data-section="address"]');
  await expect(address).toHaveAttribute("data-expanded", "true");
  // A part with something missing is not closed by Done: the footer names what it needs and the cursor goes there.
  await expect(page.getByTestId("form-footer")).toContainText(/Still needed: /);
  await page.getByTestId("section-done").click();
  await expect(address).toBeVisible();
  // Address search: the suggestions open above the sticky footer (what is under their last row is the list), Enter picks the first.
  // The lab does not serve the signed-in address-search function, so its answer is given here (the page's request is unchanged).
  await playAddressSearch(page, "UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000", "12 SMITH ST, COLLINGWOOD VIC 3066");
  await page.locator("#address-search").fill("200 Spencer St Mel");
  await expect(page.locator("#address-search-results").getByRole("option").first()).toContainText("Unit 801, 200 Spencer St, Melbourne VIC 3000");
  expect(await page.evaluate(() => { const list = document.getElementById("address-search-results")!.getBoundingClientRect(); return Boolean(document.elementFromPoint(list.left + 24, list.bottom - 6)?.closest("#address-search-results")); })).toBe(true);
  await shot(page, "student-form-address-search");
  // A mouse resting where the list opens does not change the row Enter picks (it stays the first); moving it does.
  const option = (n: number) => page.locator("#address-search-results").getByRole("option").nth(n);
  let rest = { x: 0, y: 0 };
  await expect(async () => { // again when the page scrolled in between, until the list opens with its second row under the mouse
    const box = (await option(1).boundingBox())!;
    rest = { x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) };
    await page.locator("#address-search").press("Escape");
    await expect(page.locator("#address-search-results")).toHaveCount(0);
    await page.mouse.move(rest.x, rest.y);
    await page.locator("#address-search").fill("200 Spencer St Mel");
    await page.locator("#address-search").fill("200 Spencer St Melb");
    await expect(option(1)).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=option]")?.getAttribute("data-index"), rest)).toBe("1");
  }).toPass({ timeout: 30_000 });
  await expect(option(0)).toHaveAttribute("aria-selected", "true");
  await page.mouse.move(rest.x + 20, rest.y);
  await expect(option(1)).toHaveAttribute("aria-selected", "true");
  await page.locator("#address-search").press("ArrowUp");
  await expect(option(0)).toHaveAttribute("aria-selected", "true");
  await page.locator("#address-search").press("Enter");
  await expect(page.locator('[name="au_street"]')).toHaveValue("200 Spencer St");
  await expect(page.locator('[name="au_line2"]'), "ADDRESS-UNIT-EVERYWHERE: the unit has its own field").toHaveValue("Unit 801");
  await expect(page.locator("#address-search-results")).toHaveCount(0);
  // The pick completed the part: the form moves on to the next one that needs something, and its card shows the address, nothing to fix.
  await expect(page.locator('[data-section="emergency-contact"]')).toBeVisible();
  await expect(address).toBeHidden();
  // Nobody is this student's consultant (sent by SLIT staff): what they enter is saved, and the consultant's details stay empty.
  const savedAddress = () => sql(`select concat_ws('|', s.details->>'au_line2', s.details->>'au_street', s.details->>'au_zip') from public.enrollment_students s join public.enrollment_applications a on a.student_id = s.id where a.id = '${applicationId}'`);
  await expect.poll(savedAddress, { timeout: 30_000 }).toBe("Unit 801|200 Spencer St|3000");
  await expect(page.getByText("Draft not saved")).toHaveCount(0);
  expect(sql(`select coalesce(data->'values'->>'agent_contact_name', '') from public.enrollment_applications where id = '${applicationId}'`)).toBe("");
  await back.click();
  await expect(card("Address")).toContainText("200 Spencer St");
  await expect(card("Address")).toContainText("Unit 801");
  await expect(card("Address").getByLabel("complete", { exact: true })).toBeVisible();
  // Replace keeps the old file when the new one is refused. (This file names nobody, so the
  // server's check against the passport refuses it.)
  await card("English Test").getByTestId("card-edit").click();
  const step = page.locator('[data-section="english-test"]');
  await expect(step).toHaveAttribute("data-expanded", "true");
  await expect(step.getByText("Ready for review")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await step.getByRole("button", { name: /^Replace / }).click();
  await (await chooser).setFiles({ name: `english-refused-${student.local}.pdf`, mimeType: "application/pdf", buffer: pdfFor("English") });
  await expect(step.getByText("The passport's first name wasn't found in the document holder's name", { exact: false })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(sql(`select string_agg(filename, ',') from public.enrollment_application_documents where application_id = '${applicationId}' and category = 'English Test' and is_current`)).toBe("English Test.pdf");
  await expect(step.getByText("English Test.pdf")).toBeVisible();
  await back.click();

  // The footer says how many parts are left and opens the first of them; it never signs an unfinished application.
  await expect(page.getByTestId("one-page-next")).toHaveText(/Finish \d+ parts? first: /);
  const firstOpen = ((await page.getByTestId("one-page-next").innerText()).split("first:")[1] ?? "").trim();
  await page.getByTestId("one-page-next").click();
  await expect(page.locator("[data-section]").filter({ visible: true }).first()).toContainText(firstOpen);
  await back.click();
  // The sign page: Sign and submit is blocked, every missing item is listed, and its link puts the cursor in that exact field.
  await card("Student Declaration").getByTestId("card-edit").click();
  await expect(page.getByTestId("one-page-sign")).toBeVisible();
  await expect(page.getByTestId("review-complete")).toBeVisible();
  await expect(page.getByTestId("submit-application")).toBeDisabled();
  await expect(page.getByTestId("form-footer")).toContainText(/Still to fill in: /);
  const issues = page.getByTestId("review-issues");
  // (the declaration is ticked and signed on this same page, so it is not in the list)
  await expect(page.getByRole("group", { name: "Read and sign" }).getByRole("checkbox").first()).not.toBeChecked();
  for (const text of ["Personal Details & Passport: Passport Number", "Emergency Contact: Full Name", "Unique Student Identifier (USI): USI Number"]) await expect(issues).toContainText(text);
  await expect(issues).not.toContainText("Address:");
  await expect(issues).not.toContainText("Course Information:");
  await shot(page, "student-form-review-issues");
  const label = "Phone Number";
  await issues.getByRole("button", { name: `Emergency Contact: ${label}` }).click();
  await expect(page).toHaveURL(/#emergency-contact$/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-section]")?.getAttribute("data-section"))).toBe("emergency-contact");
  const focusedLabel = await page.evaluate(() => { const wrapper = document.activeElement?.closest("[data-field]"); return wrapper?.querySelector("label")?.textContent ?? ""; });
  expect(focusedLabel.replace("*", "").trim()).toBe(label);
  // A refresh keeps everything entered: the cards open again with the address picked before.
  await page.reload();
  await expect(card("Address")).toContainText("200 Spencer St", { timeout: 30_000 });
  await expect(card("Address")).toContainText("Unit 801");
  await expect.poll(saved).toBe(pair);
  // An application with a second course: a save from the cards keeps that course's intake and start, and the first one's.
  const secondIntake = sql(`select id from public.course_intakes where course_id = '${courseA}' and label = 'INT next' and is_active`);
  sql(`set session_replication_role = replica;
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, variant, intake_id, join_date, sort_order) values ('${applicationId}', '${courseA}', 'E2IA', 'E2IA intake course', '', '${secondIntake}', current_date + 12, 2);
    update public.enrollment_application_courses set sort_order = 1 where application_id = '${applicationId}' and course_id = '${courseB}';
    update public.enrollment_applications set data = jsonb_set(data, '{values,courses_of_interest}', '["${labelB}", "${labelA}"]') where id = '${applicationId}';
    set session_replication_role = origin;`);
  const both = () => sql(`select string_agg(course_id || '|' || intake_id || '|' || coalesce(join_date::text, ''), ' + ' order by sort_order) from public.enrollment_application_courses where application_id = '${applicationId}'`);
  const before = both();
  await page.reload();
  await expect(card("Course Information")).toContainText(labelA, { timeout: 30_000 });
  await card("Emergency Contact").getByTestId("card-edit").click();
  await page.locator('[data-section="emergency-contact"] [name="ec_name"]').fill("Em Contact");
  await expect.poll(() => sql(`select s.details->>'ec_name' from public.enrollment_students s join public.enrollment_applications a on a.student_id = s.id where a.id = '${applicationId}'`), { timeout: 30_000 }).toBe("Em Contact");
  await expect(page.getByText("Draft not saved")).toHaveCount(0);
  expect(both()).toBe(before);
  sql(`update public.cms_courses set status = 'Draft' where id in ('${courseA}', '${courseB}', '${courseC}', '${courseD}')`);
});

// The Documents step asks what no document gives: the student's email, mobile and country of birth (the residency comes from the visa).
async function answerDocumentsStep(wizard: Locator, email: string, mobile: string) {
  const box = wizard.getByRole("textbox", { name: /Student's email/ });
  await expect(box).toBeVisible({ timeout: 30_000 });
  if (!(await box.inputValue())) await box.fill(email);
  await wizard.getByRole("textbox", { name: /Mobile \(or phone\)/ }).fill(mobile);
  const born = wizard.getByRole("combobox", { name: /Country of birth/ });
  if (!/India/.test((await born.inputValue().catch(() => "")) ?? "")) { await born.fill("India"); await wizard.getByRole("option", { name: "India", exact: true }).click(); }
}

test("WIZARD-NEXT-ONCE: pick intake → single Next click → lands on the next step", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("next-once");
  // A course with CoE / VoE start dates (calendar mode, as on production). Lab fixture: the course row without its AVETMISS import.
  const slug = courses[0].slug;
  const courseId = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status) select 'e2e-wno', '${slug}', '${courses[0].code}', '${courses[0].name.replace(/'/g, "''")}', 'Published'
      where not exists (select 1 from public.cms_courses where slug = '${slug}');
    set session_replication_role = origin;
    select id from public.cms_courses where slug = '${slug}' order by id limit 1;`).split("\n").pop()!;
  sql(`update public.course_intakes set is_active = false where course_id = '${courseId}';
    insert into public.course_intakes(course_id, start_date, label, study_load, is_active)
      select '${courseId}', current_date + d, l, s, true from (values (20, 'WNO CoE', 'coe'), (21, 'WNO VoE', 'voe')) v(d, l, s)
      where not exists (select 1 from public.course_intakes i where i.course_id = '${courseId}' and i.start_date = current_date + v.d);
    update public.course_intakes set is_active = true where course_id = '${courseId}' and label in ('WNO CoE', 'WNO VoE');`);
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Nora");
  await page.getByTestId("enrol-last-name").fill("Once");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = lower('${student.email}') order by a.created_at desc limit 1`);
  const docs: Array<[string, Record<string, string>]> = [["Passport", { first_name: "NORA", last_name: "ONCE", dob: "1999-04-05", passport_number: "PN1234567", passport_expiry: "2034-01-01", nationality: "India" }],
    ["Visa", { visa_subclass: "500", visa_grant_number: "0012345678903", visa_stay_until: "2034-01-01" }], ["English Test", { english_type: "IELTS Academic", english_score: "7.0" }],
    ["Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" }]];
  for (const [category, read] of docs) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename) values ('${applicationId}', '${category}', '${path}', '${category}.pdf');`);
    markStudentDocumentRead(applicationId, category, read);
  }
  await page.reload();
  const resume = page.getByRole("button", { name: /Continue my application|Resume|Open the wizard|Continue/ }).first();
  if (!(await page.locator("#wizard-title").isVisible()) && await resume.isVisible()) await resume.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
  const next = wizard.getByRole("button", { name: "Next" });
  // The documents are in; the three answers under them complete the step.
  await answerDocumentsStep(wizard, student.email, "0412 345 678");
  await expect(next).toBeEnabled({ timeout: 30_000 });
  await next.click();
  // The answer screens before the course are not what this test is about: the Course stage is opened from the progress bar.
  await expect(wizard.getByText("Personal details", { exact: true }).first().or(wizard.getByText("Address in Australia", { exact: true }).first())).toBeVisible({ timeout: 30_000 });
  await wizard.getByRole("list", { name: "Progress" }).getByRole("button", { name: "Course" }).click();
  await expect(wizard.locator("#wizard-course")).toBeVisible();
  // As on production: the start has a PreReq run leading into it and two class groups run from it. The lab has neither, so the two
  // start-date reads answer as the database does there, a little late (the student picks while they are still loading).
  const [join, preStart, preEnd] = sql(`select concat_ws('|', current_date + 20, current_date + 5, current_date + 19)`).split("|");
  await page.route(/\/rest\/v1\/rpc\/student_start_options/, async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ json: [{ side: "coe", date: preStart, prereq: true, prereqEnd: preEnd, prereqUnits: "BSBPRE101", classesFrom: join }] });
  });
  await page.route(/\/rest\/v1\/rpc\/course_batch_choices/, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.fulfill({ json: [{ id: "00000000-0000-4000-8000-00000000b001", name: "R1", first: true, seatsLeft: 5, week: [{ weekday: 1, start: "09:00", end: "13:00" }] },
      { id: "00000000-0000-4000-8000-00000000b002", name: "R2", first: false, seatsLeft: 3, week: [{ weekday: 2, start: "13:00", end: "17:00" }] }] });
  });
  // Course, then the CoE intake and its first start date, then ONE click on Next: the Study details screen opens.
  await choose(wizard.locator("#wizard-course"), `${courses[0].code} - ${courses[0].name}`);
  const coe = wizard.getByTestId("intake-load").getByRole("radio", { name: /CoE intake/ });
  await expect(coe).toBeVisible({ timeout: 30_000 });
  if ((await coe.getAttribute("aria-checked")) !== "true") await coe.click();
  await wizard.getByTestId("intake-start-option").first().locator("input").check();
  const saves: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/rpc/portal_wizard_save")) saves.push(r.postData() ?? ""); });
  // Clicked at once, while the start's class groups are still being read: the button shows it is working, a loader shows in its line,
  // and the wizard moves on by itself once they arrive (no second click).
  await wizard.getByTestId("wizard-next").click();
  await expect(wizard.getByTestId("intake-settling")).toContainText("Checking the class times");
  await expect(wizard.getByTestId("wizard-next")).toHaveAttribute("aria-busy", "true");
  await expect(wizard.getByRole("heading", { name: "Study details" })).toBeVisible({ timeout: 30_000 });
  await expect(wizard.locator("#wizard-course")).toHaveCount(0);
  // The course step's save carried the start picked and the PreReq run leading into it (read once it had arrived; the lab database has no
  // PreReq batch, so it keeps only the start).
  expect(saves.some((b) => b.includes(`"intake_join_date":"${join}"`) && b.includes(`"prereq_join_date":"${preStart}"`))).toBe(true);
  await expect.poll(() => sql(`select coalesce(data->'values'->>'intake_join_date', '') from public.enrollment_applications where id = '${applicationId}'`)).toBe(join);
});

// ------------------------------------------------------------------ Email unique within a role (2026-11-12)
const IN_USE = "This email is already in use. Please use a different email address.";
const PUBLIC_IN_USE = "An account with this email already exists. Sign in or reset your password.";

// DRAFT-RESUME (owner 2026-12-18): documents in, Personal details and Address answered; closing and reopening the draft lands on the next
// step (Language) after the wizard's loading skeleton, never step 1 with empty fields, and Back shows every answer as saved.
test("DRAFT-RESUME: documents, personal details and address done -> close -> reopen lands on Language with everything filled", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const student = person("draft-resume");
  await playAddressSearch(page, "UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000");
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Rhea");
  await page.getByTestId("enrol-last-name").fill("Resume");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = lower('${student.email}') order by a.created_at desc limit 1`);
  const docs: Array<[string, Record<string, string>]> = [["Passport", { first_name: "RHEA", last_name: "RESUME", dob: "1999-04-05", gender: "Female", passport_number: "PN7654321", passport_expiry: "2034-01-01", nationality: "India" }],
    ["Visa", { visa_subclass: "500", visa_grant_number: "0012345678903", visa_stay_until: "2034-01-01" }], ["English Test", { english_type: "IELTS Academic", english_score: "7.0" }],
    ["Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" }]];
  for (const [category, read] of docs) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename) values ('${applicationId}', '${category}', '${path}', '${category}.pdf');`);
    markStudentDocumentRead(applicationId, category, read);
  }
  // The passport only gives the first name (PASSPORT-NAME-ONLY): the other personal answers are on the student record already; no title.
  sql(`update public.enrollment_students s set details = coalesce(s.details, '{}'::jsonb) || '{"gender": "Female", "dob": "1999-04-05", "nationality": "India", "citizenship": "India", "place_of_birth": "Pune", "passport_number": "PN7654321", "passport_expiry": "2034-01-01", "birth_country": "India"}'::jsonb
    from public.enrollment_applications a where a.id = '${applicationId}' and s.id = a.student_id`);
  await page.reload();
  const resume = page.getByRole("button", { name: /Continue my application|Resume|Open the wizard|Continue/ }).first();
  // The privacy notice waits under the wizard (it is read once the wizard is closed); the wizard opens on top.
  const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
  // the draft opens the wizard by itself (Continue on the page only if it does not)
  await expect(wizard).toBeVisible({ timeout: 30_000 }).catch(async () => { await resume.click(); await expect(wizard).toBeVisible(); });
  const next = wizard.getByRole("button", { name: /^Next/ });
  // Documents done: the three answers under them complete the step, then each Next moves on until Personal details.
  await answerDocumentsStep(wizard, student.email, "03 9125 1661");
  const address = wizard.getByText("Address in Australia", { exact: true }).first();
  for (let i = 0; i < 12 && !(await address.isVisible()); i++) {
    const noOshc = wizard.getByRole("button", { name: "Continue without health insurance" });
    if (await noOshc.isVisible()) { await noOshc.click(); await page.waitForTimeout(800); continue; }
    if (await next.isEnabled()) await next.click();
    await page.waitForTimeout(800);
  }
  // PERSONAL-SKIP: the passport and the Documents step answered everything Personal details asks, so the wizard goes on to the address.
  await expect(wizard.getByText("Address in Australia", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  // The lab does not serve the signed-in address-search function, so its answer is given here (the page's request is unchanged).
  await playAddressSearch(page, "UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000");
  // HOME-ADDRESS-SEARCH (2026-12-21): the home country address has its own search below; the first is the Australian address.
  const search = wizard.getByRole("combobox", { name: /Search the address/ }).first();
  await search.fill("200 Spencer St Mel");
  await expect(page.getByRole("option").first()).toContainText("Unit 801, 200 Spencer St, Melbourne VIC 3000");
  await search.press("Enter");
  await next.click();
  await expect(wizard.getByText("Language spoken at home", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => sql(`select (data->'wizard'->>'furthestStep') || '/' || coalesce((data->'wizard'->>'activeStep'), '') from public.enrollment_applications where id = '${applicationId}'`), { timeout: 15_000 }).toBe("language/language");
  expect(sql(`select concat_ws('|', s.details->>'au_line2', s.details->>'au_street', s.details->>'au_suburb', s.details->>'au_zip') from public.enrollment_students s join public.enrollment_applications a on a.student_id = s.id where a.id = '${applicationId}'`), "ADDRESS-UNIT-EVERYWHERE: unit and street apart").toBe("Unit 801|200 Spencer St|Melbourne|3000");
  // Close (the page goes away) and reopen the draft from the list.
  await page.goto("/agency");
  await page.reload();
  const notice = page.getByRole("button", { name: "I have read this notice" });
  // a new student reads the privacy notice once, on the portal (it waited under the wizard)
  await notice.click({ timeout: 30_000 });
  await expect(notice).toHaveCount(0);
  if (!(await wizard.isVisible())) await page.getByText("Review and sign enrolment form", { exact: true }).first().click();
  const shown = page.getByRole("dialog").last();
  await expect(shown.getByText("Language spoken at home", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(shown.getByText("Personal details", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/draft-resume-landed.png", fullPage: true });
  await shown.getByRole("button", { name: /^Back/ }).click();
  await expect(shown.getByText("Unit 801, 200 Spencer St").first()).toBeVisible({ timeout: 15_000 });
  await shown.getByRole("button", { name: /^Back/ }).click();
  // Personal details: every answer is in (the mobile is answered, so not asked again); the title comes from the passport gender.
  await expect(shown.getByText("Nothing else is needed here. Press Next.")).toBeVisible({ timeout: 15_000 });
  // PERSONAL-SKIP (2026-12-21): the title is no longer asked on this step; the filled-in list says it was set automatically (Miss for a female passport, checked in the record below).
  await expect(shown.getByRole("complementary", { name: "Filled in for you" }).getByRole("listitem").filter({ hasText: "Title" })).toContainText("Set automatically");
  await page.screenshot({ path: "test-results/draft-resume-personal.png", fullPage: true });
  expect(sql(`select s.details->>'mobile' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = '${applicationId}'`)).toMatch(/9125 ?1661/);
  expect(sql(`select s.details->>'title' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = '${applicationId}'`)).toBe("Miss");
  // ADDRESS-UNIT-EVERYWHERE: the full form (staff, once the application is sent in) shows the unit and the street apart
  sql(`set session_replication_role = replica; update public.enrollment_applications set status = 'submitted' where id = '${applicationId}'`);
  const admin = await createAdmin(`unit-form-${Date.now()}`);
  const staff = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
  await staff.goto("/login"); await signInThroughTheForm(staff, admin.email); await expect(staff).toHaveURL(/\/admin/, { timeout: 60_000 });
  await staff.goto(`/admin/applications/${applicationId}?stage=1`);
  await expect(staff.locator('[name="au_street"]')).toHaveValue("200 Spencer St", { timeout: 60_000 });
  await expect(staff.locator('[name="au_line2"]')).toHaveValue("Unit 801");
  await shot(staff, "staff-form-address-unit");
  await staff.context().close();
});

test("SCAN-PROGRESS: five documents show live scanning progress (n of 5 done); the one that could not be read is listed apart with Retry / Replace file", async ({ page }) => {
  test.setTimeout(240_000);
  const student = person("scan-progress");
  await page.goto("/login?mode=enroll&as=student", { timeout: 120_000 });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Sara");
  await page.getByTestId("enrol-last-name").fill("Scan");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = lower('${student.email}') order by a.created_at desc limit 1`);
  // Five files: two read, one being read, one waiting, one that could not be read (synthetic files, no reader call).
  const states: Array<[string, Record<string, unknown>]> = [
    ["Passport", { status: "unreviewed", extracted: { first_name: "SARA" }, confirmed: {} }], ["Visa", { status: "unreviewed", extracted: { visa_subclass: "500" }, confirmed: {} }],
    ["English Test", { status: "processing" }], ["Academic", { status: "queued" }],
    ["Health Insurance", { status: "failed", error: { code: "provider_timeout", message: "The reader timed out", occurredAt: new Date().toISOString() } }]];
  for (const [category, extraction] of states) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename, metadata) values ('${applicationId}', '${category}', '${path}', '${category}.pdf', jsonb_build_object('extraction', '${JSON.stringify(extraction)}'::jsonb));`);
  }
  await page.reload();
  const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
  await expect(wizard).toBeVisible({ timeout: 60_000 });
  const panel = wizard.getByTestId("scan-progress");
  await expect(panel.getByTestId("scan-progress-heading")).toHaveText("Scanning documents: 3 of 5 done", { timeout: 30_000 });
  await expect(panel.getByTestId("scan-progress-row")).toHaveCount(4);
  await expect(panel.getByTestId("scan-progress-failed")).toContainText("Couldn't read (1)");
  await expect(panel.getByTestId("scan-progress-failed-row")).toContainText("Health Insurance.pdf");
  await expect(panel.getByTestId("scan-progress-retry")).toBeVisible();
  await expect(panel.getByTestId("scan-progress-replace")).toBeVisible();
  await shot(page, "scan-progress-live");
  // The reader finishes the other two: the panel follows by itself and folds to one line; the failed file stays listed and the form goes on.
  sql(`update public.enrollment_application_documents set metadata = jsonb_set(metadata, '{extraction}', '{"status":"unreviewed","extracted":{},"confirmed":{}}'::jsonb)
    where application_id = '${applicationId}' and category in ('English Test', 'Academic') and is_current`);
  await expect(panel.getByTestId("scan-progress-heading")).toHaveText(/^All \d documents scanned · 1 couldn't be read$/, { timeout: 30_000 });
  await expect(panel.getByTestId("scan-progress-failed-row")).toBeVisible();
  // A failed scan never blocks the form: Next stays open (TEMP-VISA-NOT-PR: the student visa answers the residency question).
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled();
  await expect(panel.getByTestId("scan-progress-manual")).toBeVisible();
  await shot(page, "scan-progress-done");
});

test("identity email: Admin > Users flags another CMS user's email live, a free one is available", async ({ page }) => {
  const admin = await createAdmin("idx-users");
  const other = await createAdmin("idx-users-other");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Invite user" }).click();
  const dialog = page.locator("div.fixed.inset-0").filter({ has: page.getByRole("button", { name: /^(Send invite|Send invitation)$/ }) }).last();
  await dialog.getByLabel("Full name").fill("Second Admin");
  const email = dialog.getByLabel("Email");
  await email.fill(`  ${other.email.toUpperCase()} `);
  await expect(dialog.getByTestId("email-in-use")).toContainText(IN_USE);
  // The live check (email_available) says taken / free only; the role detail comes with a submit error (admins only).
  await expect(dialog.getByTestId("email-in-use-details")).toHaveCount(0);
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("button", { name: "Send invite" })).toBeDisabled();
  await shot(page, "identity-users-taken");
  await email.fill(person("idx-users-free").email);
  await expect(dialog.getByTestId("email-available")).toContainText("Email available");
  await expect(dialog.getByRole("button", { name: "Send invite" })).toBeDisabled(); // STAFF-USERS: a reason is needed
  await dialog.getByTestId("invite-reason").fill("Runs admissions");
  await expect(dialog.getByRole("button", { name: "Send invite" })).toBeEnabled();
  await shot(page, "identity-users-free");
});

// STUDENT-PICKER (20261127160517): New student application picks the student from a search; agency users see their agency only.
const pickerAgency = (name: string): string => {
  const agency = sql(`insert into public.agencies(name, code, status) values ('${name}', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id`).split("\n")[0];
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/${agency}/agreement.pdf')`);
  return agency;
};
const pickerAgentLogin = async (label: string, agency: string) => {
  const who = person(label);
  const authId = await createAuthUser(who.email);
  const profile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${authId}', 'E2E ${label}', '${who.email}', '${who.local}', 'Active') returning id`).split("\n")[0];
  sql(`insert into public.agency_memberships(user_id, agency_id, role) values ('${profile}', '${agency}', 'agent')`);
  const agentId = sql(`select id from public.agents where profile_id = '${profile}'`).split("\n")[0];
  return { ...who, profile, agentId };
};
const pickerStudent = (agency: string, agentId: string | null, name: string, email: string, phone: string): string =>
  sql(`insert into public.enrollment_students(agency_id, agent_id, full_name, email, phone) values ('${agency}', ${agentId ? `'${agentId}'` : "null"}, '${name}', '${email}', '${phone}') returning id`).split("\n")[0];

test("student picker: an admin searches, selects an existing student (mobile prefilled) and starts the application for them", async ({ page }) => {
  const admin = await createAdmin("pick-admin");
  const agency = pickerAgency("E2E picker business");
  const agentId = sql(`insert into public.agents(business_id, full_name, email) values ('${agency}', 'E2E Picker Agent', '${person("pick-agent").email}') returning id`).split("\n")[0];
  const who = person("pick-existing");
  const tag = who.local.slice(-6);
  const student = pickerStudent(agency, agentId, `Pickable ${tag}`, who.email, who.phone);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/applications/new");
  await expect(page.getByTestId("student-continue")).toBeDisabled();
  await page.getByTestId("student-search").fill(`Pickable ${tag}`);
  await expect(page.getByTestId("student-result")).toHaveCount(1);
  await expect(page.getByTestId("student-result")).toContainText(who.email);
  await expect(page.getByTestId("student-add-new")).toBeVisible();
  await shot(page, "student-picker-results");
  await page.getByTestId("student-result").click();
  await expect(page.getByTestId("student-picked")).toContainText(`Pickable ${tag}`);
  await expect(page.getByTestId("student-picked")).toContainText(who.email);
  await page.getByRole("radio", { name: "No" }).check();
  await page.getByTestId("student-continue").click();
  await expect(page.getByRole("heading", { name: /^Enrollment form/, level: 2 })).toBeVisible({ timeout: 30_000 });
  expect(sql(`select count(*) from public.enrollment_students where lower(email) = '${who.email}'`)).toBe("1");
  expect(sql(`select count(*) from public.enrollment_applications where student_id = '${student}'`)).toBe("1");
});

// WIZARD-POPUPS (owner 2026-12-10): the application wizard opened in the record drawer made the drawer's popup layer inert (ALL-DRAWERS put the
// dropdowns there), so lists could not be clicked, scrolled, searched or used with the keys. Both ways of picking are checked in the drawer.
test("dropdowns in the application wizard opened in a record drawer: picked by mouse (click, scroll, search) and by keyboard (WIZARD-POPUPS)", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = await createAdmin("popup-admin");
  const agency = pickerAgency("E2E popup business");
  const agentId = sql(`insert into public.agents(business_id, full_name, email) values ('${agency}', 'E2E Popup Agent', '${person("popup-agent").email}') returning id`).split("\n")[0];
  const who = person("popup-student");
  const student = pickerStudent(agency, agentId, `Popup ${who.local.slice(-6)}`, who.email, who.phone);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // The application, its four documents read, and the wizard left on the Study details screen (it opens where it was left).
  await page.goto("/admin/applications/new");
  await page.getByTestId("student-search").fill(`Popup ${who.local.slice(-6)}`);
  await page.getByTestId("student-result").click();
  await page.getByRole("radio", { name: "No" }).check();
  await page.getByTestId("student-continue").click();
  await expect(page.locator("#wizard-title")).toBeVisible({ timeout: 30_000 });
  const applicationId = sql(`select id from public.enrollment_applications where student_id = '${student}' order by created_at desc limit 1`);
  const docs: Array<[string, Record<string, string>]> = [["Passport", { first_name: "POPUP", last_name: "STUDENT", dob: "1999-04-05", passport_number: "PP1234567", passport_expiry: "2034-01-01", nationality: "India" }],
    ["Visa", { visa_subclass: "500", visa_grant_number: "0012345678903", visa_stay_until: "2034-01-01" }], ["English Test", { english_type: "IELTS Academic", english_score: "7.0" }],
    ["Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" }]];
  for (const [category, read] of docs) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename) values ('${applicationId}', '${category}', '${path}', '${category}.pdf');`);
    markStudentDocumentRead(applicationId, category, read);
  }
  sql(`update public.enrollment_applications set data = jsonb_set(coalesce(data, '{}'::jsonb), '{wizard}', coalesce(data->'wizard', '{}'::jsonb) || '{"activeStep": "study", "docMode": "steps"}'::jsonb) where id = '${applicationId}'`);
  // Opened from the list: the application opens in the record drawer, and its wizard over it.
  await page.goto(`/admin/applications?drawer=/admin/applications/${applicationId}`);
  const wizard = page.getByRole("dialog").filter({ has: page.locator("#wizard-title") });
  await expect(wizard.locator("#wizard-study_reason")).toBeVisible({ timeout: 30_000 });
  expect(await page.getByTestId("record-drawer-overlays").evaluate((el) => el.hasAttribute("inert"))).toBe(false);

  // Mouse: open, scroll the list with the wheel, search, click an option.
  await wizard.locator("#wizard-study_reason").click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const scroller = page.locator("[data-dropdown-portal] .sel-scroll");
  if (await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 4)) {
    await scroller.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  }
  await page.locator("[data-dropdown-portal] input").fill("promotion");
  await expect(list.getByRole("option")).toHaveCount(1);
  await list.getByRole("option", { name: /To get a better job or promotion/ }).click();
  await expect(list).toHaveCount(0);
  await expect(selectOf(wizard.locator("#wizard-study_reason"))).toHaveValue("To get a better job or promotion - 05");

  // Keyboard: the trigger opens with Enter, arrows move, Enter picks; the search box takes typing.
  await wizard.locator("#wizard-study_reason").focus();
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.type("own business");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(selectOf(wizard.locator("#wizard-study_reason"))).toHaveValue(/own business/);
  await shot(page, "wizard-popups-in-drawer");
  // OSHC-STUDENT-TICKS (owner 2026-12-10): with "No" (the default), staff see the student's own statement, not ticked and not tickable.
  await expect(selectOf(wizard.locator("#wizard-oshc_require"))).toHaveValue("No");
  const oshc = wizard.getByTestId("oshc-student-ticks");
  await expect(oshc).toContainText("The student ticks this themselves");
  await expect(oshc.getByRole("checkbox")).toBeDisabled();
  await expect(oshc.getByRole("checkbox")).not.toBeChecked();
});

test("student picker: an agent adds a new student from the popup (search text prefilled) and the new student is selected", async ({ page }) => {
  const agency = pickerAgency("E2E picker agent business");
  const agent = await pickerAgentLogin("pick-new-agent", agency);
  const fresh = person("pick-new-student");
  const tag = fresh.local.slice(-6);
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/applications/new");
  await page.getByTestId("student-search").fill(`Newbie Student${tag}`);
  await expect(page.getByText(`No student matches “Newbie Student${tag}”.`)).toBeVisible();
  await page.getByTestId("student-add-new").click();
  const form = page.getByTestId("new-student-form");
  await expect(form.locator("#new-student-first")).toHaveValue("Newbie");
  await expect(form.locator("#new-student-last")).toHaveValue(`Student${tag}`);
  await form.locator("#new-student-email").fill(fresh.email);
  // STUDENT-PHONE-OPTIONAL: no mobile is asked when adding a student.
  await expect(form.locator("#new-student-mobile")).toHaveCount(0);
  await shot(page, "student-picker-new-student");
  await page.getByTestId("new-student-save").click();
  await expect(page.getByTestId("student-picked")).toContainText(`Newbie Student${tag}`);
  await expect(page.getByTestId("student-picked")).toContainText(fresh.email);
  expect(sql(`select agency_id || '|' || agent_id || '|' || coalesce(phone, 'none') from public.enrollment_students where lower(email) = '${fresh.email}'`)).toBe(`${agency}|${agent.agentId}|none`);
  await expect(page.getByTestId("student-continue")).toBeEnabled();
});

test("student picker: a duplicate email in the popup says it is in use and offers the existing student", async ({ page }) => {
  const agency = pickerAgency("E2E picker duplicate business");
  const agent = await pickerAgentLogin("pick-dup-agent", agency);
  const taken = person("pick-dup-student");
  pickerStudent(agency, agent.agentId, "Already Here", taken.email, taken.phone);
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/applications/new");
  await page.getByTestId("student-search").fill(taken.email);
  await page.getByTestId("student-add-new").click();
  const form = page.getByTestId("new-student-form");
  await expect(form.locator("#new-student-email")).toHaveValue(taken.email);
  await form.locator("#new-student-first").fill("Second");
  await form.locator("#new-student-last").fill("Copy");
  await page.getByTestId("new-student-save").click();
  await expect(form).toContainText("Email already in use.");
  await expect(page.getByTestId("new-student-in-use")).toContainText("Already Here");
  await shot(page, "student-picker-duplicate");
  await page.getByTestId("new-student-use-existing").click();
  await expect(page.getByTestId("student-picked")).toContainText("Already Here");
  expect(sql(`select count(*) from public.enrollment_students where lower(email) = '${taken.email}'`)).toBe("1");
});

test("student picker: an agent cannot find another agency's student (only their own agency's)", async ({ page }) => {
  const agency = pickerAgency("E2E picker own business");
  const other = pickerAgency("E2E picker other business");
  const agent = await pickerAgentLogin("pick-scope-agent", agency);
  const mine = person("pick-scope-mine");
  const theirs = person("pick-scope-theirs");
  const tag = mine.local.slice(-6);
  pickerStudent(agency, agent.agentId, `Scope${tag} Mine`, mine.email, mine.phone);
  pickerStudent(other, null, `Scope${tag} Theirs`, theirs.email, theirs.phone);
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/applications/new");
  await page.getByTestId("student-search").fill(`Scope${tag}`);
  await expect(page.getByTestId("student-result")).toHaveCount(1);
  await expect(page.getByTestId("student-result")).toContainText(`Scope${tag} Mine`);
  await page.getByTestId("student-search").fill(theirs.email);
  await expect(page.getByText(`No student matches “${theirs.email}”.`)).toBeVisible();
  await expect(page.getByTestId("student-result")).toHaveCount(0);
  // The page cannot widen it: the database function answers the same.
  const client = await signedInClient(agent.email);
  const { data } = await client.rpc("portal_student_search", { p_query: theirs.email });
  expect(data).toEqual([]);
});

// AGENCY-ASSISTANT (owner 2026-12-11): the agents' chat assistant answers from the agent's own data and opens records in drawers.
test("agency assistant: an agent finds their student, sees what needs action and raises a ticket from the chat (own agency only)", async ({ page }) => {
  const agency = pickerAgency("E2E assistant business");
  const other = pickerAgency("E2E assistant other business");
  const agent = await pickerAgentLogin("assist-agent", agency);
  const mine = person("assist-mine");
  const theirs = person("assist-theirs");
  const tag = mine.local.slice(-6);
  pickerStudent(agency, agent.agentId, `Assist${tag} Mine`, mine.email, mine.phone);
  pickerStudent(other, null, `Assist${tag} Theirs`, theirs.email, theirs.phone);
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.getByTestId("assistant-open").click();
  await expect(page.getByTestId("assistant-drawer")).toBeVisible();
  await expect(page.getByTestId("assistant-suggestions")).toBeVisible();
  await page.getByTestId("assistant-input").fill(`find student Assist${tag}`);
  await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-student")).toHaveCount(1);
  await expect(page.getByTestId("assistant-student")).toContainText(`Assist${tag} Mine`);
  await page.getByTestId("assistant-suggestions").getByRole("button", { name: "What needs my action?" }).click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText(/Nothing needs your action|needs? your action|not submitted yet/);
  // ASSISTANT-EVERYWHERE: the ticket is a chat (category, student, what it is about, send), not a form
  await page.getByTestId("assistant-suggestions").getByRole("button", { name: "Raise a support ticket" }).click();
  await page.getByTestId("assistant-cat-other").click();
  await expect(page.getByTestId("assistant-choices")).toContainText(`Assist${tag} Mine`);
  await expect(page.getByTestId("assistant-choices")).not.toContainText(`Assist${tag} Theirs`);
  await page.getByTestId("assistant-choices").getByRole("button", { name: `Assist${tag} Mine` }).click();
  await page.getByTestId("assistant-input").fill(`Assistant ticket ${tag}. Please call the student.`);
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-ticket-send").click();
  await expect(page.getByTestId("assistant-ticket-raised")).toBeVisible();
  expect(sql(`select t.subject || '|' || s.full_name from public.support_tickets t join public.enrollment_students s on s.id = t.student_id where t.subject = 'Assistant ticket ${tag}.'`)).toBe(`Assistant ticket ${tag}.|Assist${tag} Mine`);
  await shot(page, "agency-assistant");
  await page.getByTestId("assistant-input").fill("start a new application");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-new-only").click();
  await expect(page).toHaveURL(/drawer=/);
});

test("logi new application: the agent uploads every document first, Logi reads them, asks only what is missing and sends it to the student", async ({ page }) => {
  test.setTimeout(240_000);
  await page.route("**/functions/v1/portal-document-extract", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  const agency = pickerAgency("E2E logi business");
  const agent = await pickerAgentLogin("logi-agent", agency);
  // A course open for applications (published, with an open intake), so Logi has one to offer.
  const logiCourse = `logi-c-${Date.now().toString(36)}`;
  const logiCode = `LG${Date.now().toString(36).slice(-6).toUpperCase()}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${logiCourse}', '${logiCourse}', '${logiCode}', 'Logi test course', 'Published', '0803', '511111', 'Certificate III');
    insert into public.course_intakes(course_id, start_date, label, is_active) values ('${logiCourse}', current_date + 40, null, true);
    insert into public.cms_course_units(id, course_id, code, name) values ('${logiCourse}-u1', '${logiCourse}', 'ZZ${logiCode}', 'ZZ logi unit');
    insert into public.course_fee_items(course_id, item_type, label, amount_cents, included_in_total, refundable) values ('${logiCourse}', 'tuition', 'Tuition', 500000, true, false);
    update public.cms_courses set status = 'Published' where id = '${logiCourse}'`);
  expect(sql(`select status from public.cms_courses where id = '${logiCourse}'`)).toBe("Published");
  const student = person("logi-student");
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.getByTestId("assistant-open").click();
  await page.getByTestId("assistant-input").fill("start a new application");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-new-with-student").click();
  // 0. the student's first and last name come first (LOGI-NAME-FIRST)
  for (const answer of ["Logi", "Student"]) { await page.getByTestId("assistant-input").fill(answer); await page.getByTestId("assistant-send").click(); }
  // each upload is held a moment so the scanner can be seen
  await page.route("**/functions/v1/validated-document-upload", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  // 1. the email comes next (LOGI-EMAIL-FIRST): the student and the draft are made
  await page.getByTestId("assistant-input").fill(student.email);
  await page.getByTestId("assistant-send").click();
  // 2. every document at once (the names say nothing: each is scanned)
  await page.getByTestId("assistant-file-input").setInputFiles(["Passport", "English", "Academic"].map((cat, i) => ({ name: `doc-${i}-${student.local}.pdf`, mimeType: "application/pdf", buffer: pdfFor(cat) })));
  await expect(page.getByTestId("assistant-scanning")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("assistant-scanning")).toContainText(/File \d of 3/);
  await shot(page, "logi-scanning");
  await expect(page.getByTestId("assistant-uploaded")).toHaveCount(3, { timeout: 90_000 });
  const app = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where s.email = '${student.email}'`);
  expect(sql(`select string_agg(category, ',' order by category) from public.enrollment_application_documents where application_id = '${app}' and is_current`)).toBe("Academic,English Test,Passport");
  // 3. the reader read the passport: name, date of birth, nationality and passport are not asked
  markStudentDocumentRead(app, "Passport", { first_name: "LOGI", last_name: "STUDENT", dob: "1999-04-05", passport_number: "PL1234567", passport_expiry: "2034-01-01", nationality: "India" });
  markStudentDocumentRead(app, "English Test", { english_type: "IELTS Academic", english_score: "7.0" });
  markStudentDocumentRead(app, "Academic", { academic_institution: "Example University" });
  // 4. only the basic answers still empty, worded with the student's name; the address and the emergency contact are one answer each
  await expect(page.getByTestId("assistant-left")).toContainText("Just 16 quick questions to finish Logi’s application", { timeout: 90_000 });
  await expect(page.getByTestId("assistant-bot").last()).toHaveText("What is Logi’s gender?");
  await page.getByTestId("assistant-opt-gender").filter({ hasText: "Female" }).click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("What is Logi’s mobile number?");
  await page.getByTestId("assistant-input").fill("0412 345 678");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-choices").getByRole("button", { name: /same as nationality/ }).click();
  await page.getByTestId("assistant-opt-address_type").filter({ hasText: "In Australia" }).click();
  // the address is looked up and picked (written as the real service writes it)
  await playAddressSearch(page, "UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000");
  await expect(page.getByTestId("assistant-bot").last()).toContainText("home address in Australia");
  await page.getByTestId("assistant-input").fill("200 Spencer St Melbourne"); await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-address-pick").first()).toHaveText("Unit 801, 200 Spencer St, Melbourne VIC 3000"); await page.getByTestId("assistant-address-pick").first().click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("in an emergency", { timeout: 30_000 });
  await page.getByTestId("assistant-input").fill("Ravi Student +91 98765 43210"); await page.getByTestId("assistant-send").click();
  // after the documents were read, nothing they gave is asked again, and the address / contact are not asked in parts
  const asked = (await page.getByTestId("assistant-bot").allTextContents()).join(" ").split("I’ve read the documents")[1] ?? "";
  expect(asked).toContain("quick questions");
  for (const never of ["first (given) name", "last (family) name", "date of birth", "passport number", "citizen of", "Which suburb", "postcode?", "emergency contact’s phone"]) expect(asked).not.toContain(never);
  // 4b. every mandatory AVETMISS and study answer (LOGI-AVETMISS), with the follow-ups each answer needs
  const opt = async (name: string, text: string | RegExp) => page.getByTestId(`assistant-opt-${name}`).filter({ hasText: text }).first().click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("Does Logi speak a language other than English at home?");
  await opt("language_home", "Another language");
  await expect(page.getByTestId("assistant-bot").last()).toContainText("Which language does Logi speak at home?");
  await page.getByTestId("assistant-input").fill("Hindi"); await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("How well does Logi speak English?");
  await page.getByTestId("assistant-code-english_proficiency_code").first().click();
  await opt("atsi", /^No$/);
  await opt("disability", /^Yes$/);
  await page.getByTestId("assistant-code-disability_types").first().click();
  await page.getByTestId("assistant-codes-done").click();
  await opt("school_level", "Year 12 or equivalent");
  await expect(page.getByTestId("assistant-bot").last()).toContainText("In which year was it completed?");
  await page.getByTestId("assistant-input").fill("2001"); await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("In which year was it completed?"); // 2001: before the student was 5
  await page.getByTestId("assistant-input").fill("2016"); await page.getByTestId("assistant-send").click();
  await opt("secondary_enrolled", /^No$/);
  await opt("prior_ed", /^Yes$/);
  await page.getByTestId("assistant-prior-level").first().click();
  await page.getByTestId("assistant-prior-where").first().click();
  await page.getByTestId("assistant-prior-done").click();
  await page.getByTestId("assistant-opt-employment").first().click();
  await page.getByTestId("assistant-opt-study_reason").first().click();
  await opt("rpl", /^No$/);
  await opt("oshc_require", /^Yes$/);
  await expect(page.getByTestId("assistant-course").first()).toBeVisible({ timeout: 30_000 });
  const answers = `public.application_data('${app}')->'values'`;
  expect(sql(`select concat_ws('|', ${answers}->>'language_other', ${answers}->>'atsi', ${answers}->>'school_level', ${answers}->>'year_completed', ${answers}->>'secondary_enrolled', ${answers}->>'rpl', ${answers}->>'oshc_require')`))
    .toBe("Hindi|No|Year 12 or equivalent - 12|2016|No|No|Yes");
  expect(sql(`select (coalesce(${answers}->>'disability_types', '') <> '' and coalesce(${answers}->>'english_proficiency_code', '') <> '' and ${answers}->>'prior_education' like '%recognition%' and coalesce(${answers}->>'employment', '') <> '' and coalesce(${answers}->>'study_reason', '') <> '')::text`)).toBe("true");
  // 5. course and start date, then send to the student (the agent's submit; the student signs)
  await page.getByTestId("assistant-course").first().click();
  await expect(page.getByTestId("assistant-intake").first().or(page.getByTestId("assistant-app-ready"))).toBeVisible({ timeout: 30_000 });
  if (await page.getByTestId("assistant-intake").first().isVisible()) await page.getByTestId("assistant-intake").first().click();
  await expect(page.getByTestId("assistant-app-ready")).toContainText("Logi Student");
  await shot(page, "logi-new-application");
  expect(sql(`select concat_ws('|', s.details->>'first_name', s.details->>'gender', s.details->>'mobile', s.details->>'au_state', s.details->>'ec_name') from public.enrollment_students s where s.email = '${student.email}'`))
    .toBe("Logi|Female|+61412345678|VIC|Ravi Student");
  expect(sql(`select concat_ws('|', s.details->>'au_line2', s.details->>'au_street', s.details->>'au_suburb', s.details->>'au_zip', s.details->>'ec_phone') from public.enrollment_students s where s.email = '${student.email}'`))
    .toBe("Unit 801|200 Spencer St|Melbourne|3000|+919876543210");
  expect(sql(`select count(*) from public.enrollment_application_courses where application_id = '${app}'`)).toBe("1");
  // The lab has no published invitation settings (hosted has; application_student_signs.sql stands them in too) and tests send no email,
  // so the invite function's reply is stood in; the request Logi makes is checked.
  let inviteBody: { applicationId?: string; channels?: string[] } = {};
  await page.route("**/functions/v1/student-application-invite*", (route) => {
    inviteBody = route.request().postDataJSON() ?? {};
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, sms: "sent" }) });
  });
  await page.getByTestId("assistant-app-send").click();
  await expect(page.getByTestId("assistant-app-sent").or(page.getByTestId("assistant-error"))).toBeVisible({ timeout: 60_000 });
  await shot(page, "logi-new-application-sent");
  await expect(page.getByTestId("assistant-app-sent")).toContainText(student.email);
  expect(inviteBody).toEqual({ applicationId: app, channels: ["email", "sms"] });
  // LOGI-EMAIL-ON-FILE (owner 2026-12-11: "Chatbot didn't check email ... was already there"): the same email again is said, with the
  // student's application, before anything is made; "Use another email" asks again and no second student or application is made
  await page.getByTestId("assistant-input").fill("start a new application"); await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-new-with-student").last().click();
  for (const answer of ["Logi", "Student"]) { await page.getByTestId("assistant-input").fill(answer); await page.getByTestId("assistant-send").click(); }
  await page.getByTestId("assistant-input").fill(student.email.toUpperCase()); await page.getByTestId("assistant-send").click();
  await expect(page.getByTestId("assistant-email-on-file")).toContainText("is already on record with 1 application", { timeout: 30_000 });
  await shot(page, "logi-email-on-file");
  await page.getByTestId("assistant-email-other").click();
  await expect(page.getByTestId("assistant-bot").last()).toContainText("email address");
  expect(sql(`select count(*) from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where s.email = '${student.email}'`)).toBe("1");
});

// VIEW-AS-MOVABLE (owner 2026-12-11: "make admin view at bottom movable ... need to move up"): the Switch view bar is dragged by its handle,
// stays on screen, keeps its place after the page opens again, and moves with the arrow keys.
test("switch view bar: dragged up by its handle, kept on screen and where it was left (VIEW-AS-MOVABLE)", async ({ page }) => {
  const student = await createStudentLogin("viewas-move");
  await signInThroughTheForm(page, student.email);
  await expect(page).toHaveURL(/\/agency/);
  // The bar shows while an admin's kept session points at this account (as Switch view leaves it).
  await page.evaluate((id) => localStorage.setItem("skyline.viewAs", JSON.stringify({ kind: "student", adminEmail: "admin@example.test", testUserId: id, at: Date.now(), access: "x", refresh: "x" })), student.id);
  await page.reload();
  const bar = page.getByTestId("view-as-banner");
  await expect(bar).toBeVisible();
  const before = (await bar.boundingBox())!;
  const handle = (await page.getByTestId("view-as-move").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 300, { steps: 8 });
  await page.mouse.up();
  const moved = (await bar.boundingBox())!;
  expect(before.y - moved.y).toBeGreaterThan(250);
  await shot(page, "view-as-moved");
  // never off screen: a drag far past the top stops at the edge
  await page.mouse.move(handle.x + handle.width / 2, moved.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, -2000, { steps: 8 });
  await page.mouse.up();
  const top = (await bar.boundingBox())!;
  expect(top.y).toBeGreaterThanOrEqual(0);
  await page.reload();
  await expect(bar).toBeVisible();
  expect(Math.abs((await bar.boundingBox())!.y - top.y)).toBeLessThan(4);
  // the arrow keys move it too
  await page.getByTestId("view-as-move").focus();
  await page.keyboard.press("ArrowDown");
  expect((await bar.boundingBox())!.y - top.y).toBeGreaterThan(15);
});

test("assistant everywhere: a student asks for leave and sends a question from the chat; an Admin approves the leave in their chat", async ({ page }) => {
  const student = await createStudentLogin("assist-student");
  const tag = student.local.slice(-6);
  sql(`update public.enrollment_students set full_name = 'Leave${tag} Student' where id = '${student.student}'`);
  // An enrolled student gets the full assistant; the Qualification read is stood in for (the leave and ticket calls are real)
  await page.route("**/rest/v1/rpc/portal_my_qualifications", (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify([{ id: crypto.randomUUID(), status: "active", label: "Active", courseCode: "E2E101", courseName: "E2E course", intakeName: null, type: null, startDate: null, endDate: null, resumeDate: null, documents: [] }]) }));
  await signInThroughTheForm(page, student.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.getByRole("button", { name: "I have read this notice" }).click();
  await page.getByTestId("assistant-open").click();
  await page.getByTestId("assistant-s-leave").click();
  await page.getByTestId("assistant-from-1").click();
  await page.getByTestId("assistant-to-same").click();
  await page.getByTestId("assistant-reason-0").click();
  await page.getByTestId("assistant-skip").click();
  await page.getByTestId("assistant-leave-send").click();
  await expect(page.getByTestId("assistant-leave-sent")).toBeVisible();
  expect(sql(`select status from public.student_absence_requests where student_id = '${student.student}'`)).toBe("pending");
  // typed day words work too, and an overlap is refused with the server's message
  await page.getByTestId("assistant-input").fill("I'm sick tomorrow");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-input").fill("tomorrow");
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-to-same").click();
  await page.getByTestId("assistant-reason-0").click();
  await page.getByTestId("assistant-skip").click();
  await page.getByTestId("assistant-leave-send").click();
  await expect(page.getByTestId("assistant-error").last()).toContainText("You already asked for leave on some of these days.");
  await page.getByTestId("assistant-s-ticket").click();
  await page.getByTestId("assistant-cat-course_training").click();
  await page.getByTestId("assistant-input").fill(`Student question ${tag}. When is the next class?`);
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-ticket-send").click();
  await expect(page.getByTestId("assistant-ticket-raised")).toBeVisible();
  expect(sql(`select category from public.support_tickets where subject = 'Student question ${tag}.'`)).toBe("course_training");
  await shot(page, "student-assistant");
  await page.unroute("**/rest/v1/rpc/portal_my_qualifications");
  await signOutEverywhere(page);
  const admin = await createAdmin("assist-admin");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await expect(page.getByTestId("assistant-open")).toBeInViewport();
  await shot(page, "admin-assistant-button");
  await page.getByTestId("assistant-open").click();
  await page.getByTestId("assistant-a-today").click();
  await page.getByTestId("assistant-today-leave").click();
  const row = page.getByTestId("assistant-leave-row").filter({ hasText: `Leave${tag} Student` });
  await row.getByTestId("assistant-leave-approve").click();
  await expect(page.getByTestId("assistant-decided").last()).toContainText(`Approved: Leave${tag} Student`);
  expect(sql(`select status from public.student_absence_requests where student_id = '${student.student}'`)).toBe("approved");
  await page.getByTestId("assistant-input").fill(`Leave${tag}`);
  await page.getByTestId("assistant-send").click();
  await page.getByTestId("assistant-student-open").first().click();
  await expect(page).toHaveURL(new RegExp(`drawer=.*${student.student}`));
  await expect(page.getByTestId("assistant-drawer")).toBeVisible();
  await shot(page, "admin-assistant");
});

test("identity email: portal Add user flags another agency's agent live, and a student login on submit (one portal role per login)", async ({ page }) => {
  const admin = person("idx-portal-admin");
  const adminId = await createAuthUser(admin.email);
  const agency = sql(`insert into public.agencies(name, code, status) values ('E2E identity portal', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id`).split("\n")[0];
  const profile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${adminId}', 'E2E Agency Admin', '${admin.email}', '${admin.local}', 'Active') returning id`).split("\n")[0];
  sql(`insert into public.agency_memberships(user_id, agency_id, role) values ('${profile}', '${agency}', 'agency_admin')`);
  const elsewhere = sql(`insert into public.agencies(name, code, status) values ('E2E identity other', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id`).split("\n")[0];
  const otherAgent = person("idx-portal-agent").email;
  sql(`insert into public.agents(business_id, full_name, email) values ('${elsewhere}', 'Other Agent', '${otherAgent}')`);
  const student = await createStudentLogin("idx-portal-student");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/users");
  await page.getByRole("button", { name: "Add user" }).first().click();
  const dialog = page.locator("div.fixed.inset-0").filter({ has: page.getByRole("button", { name: /^(Send invite|Send invitation)$/ }) }).last();
  await dialog.getByLabel("Full name").fill("Invited Person");
  const email = dialog.getByLabel("Email address");
  await email.fill(otherAgent);
  await expect(dialog.getByTestId("email-in-use")).toContainText(IN_USE);
  await expect(dialog.getByTestId("email-in-use-details")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Send invitation" })).toBeDisabled();
  await shot(page, "identity-portal-taken");
  await email.fill(student.email);
  await expect(dialog.getByTestId("email-available")).toBeVisible();
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByTestId("email-in-use")).toContainText(IN_USE);
  await expect(email).toHaveAttribute("aria-invalid", "true");
  expect(sql(`select count(*) from public.agency_invitations where email = '${student.email}' and role <> 'student'`)).toBe("0");
  await shot(page, "identity-portal-role-conflict");
});

test("identity email: public student sign-up with an email that already has an account says so, with Sign in and Forgot password", async ({ page }) => {
  resetRateLimits();
  // A student who already signs in. (An email on a record with no sign-in takes the existing claim flow instead.)
  const existing = await createStudentLogin("idx-public");
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Asha");
  await page.getByTestId("enrol-last-name").fill("Student");
  await page.getByPlaceholder("you@example.com").fill(existing.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const message = page.getByTestId("email-in-use");
  await expect(message).toContainText(PUBLIC_IN_USE);
  await expect(message.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  await expect(message.getByRole("link", { name: "Forgot password" })).toHaveAttribute("href", "/forgot-password");
  await expect(message).not.toContainText(/student|agent|staff/i);
  await shot(page, "identity-public-signup");
});

// ------------------------------------------------------------------ Application status workflow (20261113260000)
// Statuses, labels and moves come from the database; Take action shows only the allowed moves; the offer letter (template or
// upload) goes to the agent or the student; accepting it moves the application on; the backend refuses everything else.
// ACM (2026-12-10): a new application needs the agency's signed agreement; the fixture records one (business_documents agent_agreement).
const wfAgency = (label: string) => sql(`with g as (insert into public.agencies(name, code, status) values ('E2E ${label}', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id),
  d as (insert into public.business_documents(business_id, kind, file_name, storage_path) select id, 'agent_agreement', 'agreement.pdf', 'fixtures/e2e/' || id || '/agreement.pdf' from g)
  select id from g`).split("\n")[0];
// Statuses an application can be written with before the student has signed; every other status needs the student's signed
// submission first (trigger a0_application_submitted_signed, 20261127180517) and complete AVETMISS details (avetmiss_application_submit).
const WF_UNSIGNED = ["draft", "action_required", "rejected", "withdrawn"];
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
/** Completes the student's AVETMISS details the submit guard checks (USI is not needed to submit); values already there are kept. */
const wfAvetmissStudent = (student: string, name: string) => {
  const [first, ...rest] = name.split(/\s+/);
  sql(`update public.enrollment_students set sex_code = coalesce(sex_code, 'M'), birth_country_code = coalesce(birth_country_code, '1101'),
    home_language_code = coalesce(home_language_code, '1201'), indigenous_status_code = coalesce(indigenous_status_code, '4'),
    school_level_code = coalesce(school_level_code, '12'), school_level_year = coalesce(school_level_year, '2017'), at_school_flag = coalesce(at_school_flag, 'N'),
    labour_force_code = coalesce(labour_force_code, '01'), disability_flag = coalesce(disability_flag, 'N'), prior_education_flag = coalesce(prior_education_flag, 'N'),
    details = ${q(JSON.stringify({ first_name: first, last_name: rest.join(" ") || first, dob: "2000-01-01", au_street: "1 Test St", au_suburb: "Melbourne", au_zip: "3000", au_state: "VIC" }))}::jsonb || coalesce(details, '{}'::jsonb)
    where id = ${q(student)}`);
};
const wfApplication = (agency: string, status: string, name: string, extra: Record<string, string | null> = {}) => {
  const signed = !WF_UNSIGNED.includes(status);
  const email = extra.student_email ?? `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`;
  let data = extra.data ?? "{}";
  let student = extra.student_id ?? null;
  if (signed) {
    // Only the student submits: a submitted (or later) application has a student record with its AVETMISS details and a study reason.
    student ??= sql(`insert into public.enrollment_students(agency_id, full_name, email) values (${q(agency)}, ${q(name)}, ${q(email)}) returning id`).split("\n")[0];
    wfAvetmissStudent(student, name);
    const parsed = JSON.parse(data) as { values?: Record<string, unknown> };
    data = JSON.stringify({ ...parsed, values: { study_reason: "12", ...(parsed.values ?? {}) } });
  }
  const fields: Record<string, string | null> = { ...extra, agency_id: agency, status: signed ? "draft" : status, student_name: name, student_email: email, ...(student ? { student_id: student } : {}) };
  delete fields.data;
  const cols = [...Object.keys(fields), "data"];
  const vals = [...Object.values(fields).map((v) => (v === null ? "null" : q(v))), `${q(data)}::jsonb`];
  const id = sql(`insert into public.enrollment_applications(${cols.join(", ")}) values (${vals.join(", ")}) returning id`).split("\n")[0];
  if (signed) {
    // The student signs and submits: the signed path's last step (version, receipt, submitted event, audit), as after skyline_private.student_sign,
    // by the student's sign-in when the fixture has one (else a stand-in id: most fixtures need no student login).
    const actor = `coalesce((select p.auth_user_id from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where m.student_id = ${q(student!)} and m.role = 'student' limit 1), gen_random_uuid())`;
    sql(`select skyline_private.application_finalize(${q(id)}, ${actor}, ${q(name)}, 'submit', ${q(`e2e-${id}`)}, '[]'::jsonb)`);
    // Staff then move it on (a later status the test starts from).
    if (status !== "submitted") sql(`begin; select set_config('portal.status_command', ${q(id)}, true); update public.enrollment_applications set status = ${q(status)} where id = ${q(id)}; commit;`);
  }
  return id;
};
/** Opens an application and its Issue offer letter drawer from Take action in the page header. */
const openIssueOffer = async (page: import("@playwright/test").Page, id: string) => {
  await page.goto(`/admin/applications/${id}`);
  await page.getByTestId("take-action").first().click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: "Issue offer letter" }).click();
};
/** What the list offers for a status, from the transitions table (primary icon button; the "⋯" menu: the rest, Reject / Withdraw last). */
const wfMenu = (status: string) => {
  // WITHDRAW-BEFORE-ACCEPT (owner 2026-12-18): only the moves an Admin may make (Withdraw is the agency's or the student's).
  const rows = sql(`select label || chr(9) || is_primary::text from public.application_status_transitions where from_status = '${status}' and is_active and not is_automatic and 'Admin' = any(allowed_roles) order by (tone = 'danger'), sort, action_key`)
    .split("\n").filter(Boolean).map((line) => line.split("\t"));
  return { primary: rows.find((r) => r[1] === "true")?.[0] ?? null, menu: rows.filter((r) => r[1] !== "true").map((r) => r[0]) };
};
const wfLabel = (status: string, action: string) => sql(`select label from public.application_status_transitions where from_status = '${status}' and action_key = '${action}'`);
const wfStatusHint = (status: string) => sql(`select hint from public.application_statuses where value = '${status}'`);
const wfStatusLabel = (status: string) => sql(`select label from public.application_statuses where value = '${status}'`);
const wfPortalUser = async (label: string, agency: string, role: "agent" | "student", studentId?: string) => {
  const who = person(label);
  const authId = await createAuthUser(who.email);
  const profile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${authId}', 'E2E ${label}', '${who.email}', '${who.local}', 'Active') returning id`).split("\n")[0];
  sql(`insert into public.agency_memberships(user_id, agency_id, role${studentId ? ", student_id" : ""}) values ('${profile}', '${agency}', '${role}'${studentId ? `, '${studentId}'` : ""})`);
  return { ...who, profile };
};

test("status workflow: the list opens an application from its name; Take action lists only the backend's moves; the backend refuses the rest", async ({ page }) => {
  const admin = await createAdmin("wf-list");
  const agency = wfAgency("workflow list");
  const tag = person("wf-tag").local.slice(-6);
  const names = { submitted: `WF${tag} Submitted`, action_required: `WF${tag} Action`, offer_issued: `WF${tag} Offer`, awaiting_induction: `WF${tag} Induction` };
  // Enrolled is retired (Issue CoE / VoE moves on to Awaiting induction): the last row is Awaiting induction, written as a fixture (the CoE steps are
  // covered by the status flow test); INDUCTION-ONLY-PATH: its menu offers no move to Active.
  const ids = Object.fromEntries(Object.entries(names).map(([status, name]) => [status, wfApplication(agency, status === "awaiting_induction" ? "submitted" : status, name)])) as Record<keyof typeof names, string>;
  sql(`set session_replication_role = replica; update public.enrollment_applications set status = 'awaiting_induction' where id = '${ids.awaiting_induction}'; set session_replication_role = origin;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/applications");
  await page.getByPlaceholder("Search name, email or reference").fill(`WF${tag}`);
  const row = (name: string) => page.locator("tr", { hasText: name });
  await expect(row(names.submitted)).toBeVisible();
  // Labels from the database, as read-only badges; no View button.
  await expect(row(names.offer_issued).getByTestId("status-badge")).toHaveText("Offer letter issued");
  await expect(row(names.submitted).getByRole("link", { name: "View" })).toHaveCount(0);
  // The student name opens the application.
  await row(names.submitted).getByTestId("application-open").click();
  await expect(page).toHaveURL(new RegExp(`/admin/applications/${ids.submitted}`));
  await page.goBack();
  await page.getByPlaceholder("Search name, email or reference").fill(`WF${tag}`);
  // Actions: exactly the staff moves of each status from the backend (expected values read from the database, not written here):
  // the primary one as an icon button, the rest in the "⋯" menu with Reject / Withdraw last.
  const menuOf = async (name: string) => {
    await row(name).getByTestId("take-action").click();
    const items = await page.getByTestId("take-action-menu").getByRole("menuitem").allInnerTexts();
    await page.keyboard.press("Escape");
    return items.map((item) => item.trim());
  };
  for (const status of ["submitted", "action_required", "offer_issued", "awaiting_induction"] as const) {
    const expected = wfMenu(sql(`select status from public.enrollment_applications where id = '${ids[status]}'`));
    if (expected.primary) await expect(row(names[status]).getByTestId("primary-action")).toHaveAttribute("aria-label", expected.primary);
    else await expect(row(names[status]).getByTestId("primary-action")).toHaveCount(0);
    // STATUS-DIALOGS (owner 2026-12-07): the workflow moves first, then the Admin's "Change status to" list by status name (never Offer accepted, which
    // only the student or agent sets, nor Active, which only the Qualification / finished induction sets)
    const moves = expected.menu.filter((label) => !label.startsWith("Set to "));
    // WITHDRAW-BEFORE-ACCEPT: a status with no Admin move left (Awaiting induction: Withdraw was its last) shows no menu at all
    if (!expected.menu.length) { await expect(row(names[status]).getByTestId("take-action")).toHaveCount(0); continue; }
    const items = await menuOf(names[status]);
    expect(items.slice(0, moves.length), status).toEqual(moves);
    expect(items.slice(moves.length), status).not.toContain(wfStatusLabel("offer_accepted"));
    expect(items.slice(moves.length), status).not.toContain(wfStatusLabel("active"));
  }
  expect(wfMenu("offer_issued").menu, "no manual Mark offer accepted").not.toContain("Mark offer accepted");
  await shot(page, "workflow-list");
  // A reason from the backend's list is required to reject; the badge changes at once, the toast offers Undo, then Final.
  await row(names.action_required).getByTestId("take-action").click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: wfLabel("action_required", "reject"), exact: true }).click();
  const dialog = page.getByTestId("reason-dialog");
  await expect(dialog.getByTestId("dialog-application")).toContainText(names.action_required);
  await expect(dialog.getByTestId("reason-confirm")).toBeDisabled();
  const reasons = (await dialog.getByTestId("reason-select").locator("option").allInnerTexts()).slice(1);
  expect(reasons).toEqual(sql(`select string_agg(label, '|' order by is_other, sort, lower(label)) from public.status_reasons where status = 'rejected' and is_active`).split("|"));
  await choose(dialog.getByTestId("reason-select"), { label: "Other" });
  await expect(dialog.getByTestId("reason-confirm")).toBeDisabled();
  await dialog.getByTestId("reason-other").fill("Course is full");
  await dialog.getByTestId("reason-confirm").click();
  await expect(row(names.action_required).getByTestId("status-badge")).toHaveText(wfStatusLabel("rejected"));
  await expect(page.getByText(`${names.action_required} is now ${wfStatusLabel("rejected")}.`)).toBeVisible();
  await expect(page.getByTestId("toast-action")).toHaveText("Undo");
  // Rejected is a final status (an Admin still sees the "Set to" moves in the row menu, so the row shows no Final marker for them)
  expect(sql(`select is_final::text from public.application_statuses where value = 'rejected'`)).toBe("true");
  expect(sql(`select status || '|' || h.reason from public.enrollment_applications a join public.enrollment_application_status_history h on h.application_id = a.id where a.id = '${ids.action_required}' order by h.created_at desc limit 1`)).toBe("rejected|Course is full");
  // The backend refuses moves the workflow does not allow, whoever asks.
  const client = await signedInClient(admin.email);
  const jump = await client.rpc("portal_set_application_status", { p_application_id: ids.submitted, p_status: "offer_accepted", p_note: "skip the letter" });
  expect(jump.error?.message).toMatch(/Offer accepted is set when the student or agent accepts the offer/);
  const direct = await client.rpc("portal_set_application_status", { p_application_id: ids.submitted, p_status: "offer_issued", p_note: "" });
  expect(direct.error?.message).toMatch(/Issue offer letter/);
  const back = await client.rpc("portal_set_application_status", { p_application_id: ids.awaiting_induction, p_status: "submitted", p_note: "" });
  expect(back.error?.message).toMatch(/Invalid admissions transition/);
  // INDUCTION-ONLY-PATH: Awaiting induction never moves to Active by hand (only the finished induction session does)
  const active = await client.rpc("portal_set_application_status", { p_application_id: ids.awaiting_induction, p_status: "active", p_note: "" });
  expect(active.error?.message).toMatch(/Invalid admissions transition|induction session is finished/);
  expect(sql(`select status from public.enrollment_applications where id = '${ids.awaiting_induction}'`)).toBe("awaiting_induction");
  const staffAccept = await client.rpc("portal_offer_accept", { p_application: ids.offer_issued });
  expect(staffAccept.error?.message).toMatch(/Only the student or agent/);
  const automatic = await client.rpc("change_application_status", { p_application: ids.offer_issued, p_action: "accept_offer", p_payload: {} });
  expect(automatic.error?.message).toMatch(/automatically/);
});

test("status flow: Submitted → Issue offer letter → accepted → Issue CoE / VoE → Enrolled (one step); Withdraw needs a reason", async ({ page, browser }) => {
  const admin = await createAdmin("flow-main");
  const agency = wfAgency("main flow");
  const agent = await wfPortalUser("flow-agent", agency, "agent");
  const tag = agent.local.slice(-6);
  const name = `Flow${tag} Student`;
  const id = wfApplication(agency, "submitted", name, { created_by: agent.profile, assigned_agent_id: agent.profile, data: `{"values":{"first_name":"Flow${tag}","last_name":"Student"}}` });
  wfApplication(agency, "submitted", `Flow${tag} Other`);
  // TEST student (TEST-USI-PLACEMENT): Issue CoE / VoE places them without a Registry-verified USI (the USI test environment is not configured in the lab)
  sql(`set session_replication_role = replica; update public.enrollment_students set is_test = true where id = (select student_id from public.enrollment_applications where id = '${id}'); set session_replication_role = origin;`);
  // INDUCTION-NO-QUALIFICATION (owner 2026-12-17): issuing the CoE makes the Qualification or fails, so the student has a course, an intake and
  // the AVETMISS details placement needs
  const flowCourse = `course-flow-e2e-${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
    values ('${flowCourse}', '${flowCourse}', 'ZZF${tag}', 'ZZ E2E flow course ${tag}', 'Published', 'Face to Face', '0403', '332211', 'Certificate III');
    set session_replication_role = replica;
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('${flowCourse}', public.course_intake_today() + 14, 'ZZ E2E flow intake', 'coe') returning id)
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) select '${id}', '${flowCourse}', 'ZZF${tag}', 'ZZ E2E flow course ${tag}', i.id from i;
    update public.enrollment_students set sex_code = 'F', birth_country_code = '7103', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12',
      school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N', residency_status = 'international',
      details = coalesce(details, '{}'::jsonb) || '{"first_name": "Flow${tag}", "last_name": "Student", "dob": "2000-01-01", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India"}'::jsonb
     where id = (select student_id from public.enrollment_applications where id = '${id}');
    set session_replication_role = origin;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/applications");
  await page.getByPlaceholder("Search name, email or reference").fill(`Flow${tag}`);
  const row = (text: string) => page.locator("tr", { hasText: text });
  const statusOf = () => sql(`select status from public.enrollment_applications where id = '${id}'`);
  const primaryOf = (status: string) => wfMenu(status).primary!;

  // 1. Submitted: the primary icon button issues the offer letter (uploaded here; templates are covered by their own tests).
  await expect(row(name).getByTestId("primary-action")).toHaveAttribute("aria-label", primaryOf("submitted"));
  await row(name).getByTestId("primary-action").click();
  const offer = page.getByTestId("offer-letter-drawer");
  await expect(offer.getByTestId("offer-recipient")).toContainText(agent.email);
  await offer.getByTestId("offer-mode").getByRole("radio", { name: "Upload letter" }).click();
  await offer.locator("#offer-upload").setInputFiles({ name: "LOO.pdf", mimeType: "application/pdf", buffer: PDF });
  await offer.getByTestId("send-offer-letter").click();
  await expect.poll(statusOf).toBe("offer_issued");
  await expect(row(name).getByTestId("status-badge")).toHaveText(wfStatusLabel("offer_issued"));

  // 2. The agent accepts in the portal (the system path; no staff "Mark offer accepted"); who and when are recorded.
  const agentContext = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` });
  const agentPage = await agentContext.newPage();
  await signInThroughTheForm(agentPage, agent.email);
  await expect(agentPage).toHaveURL(/\/agency/, { timeout: 30_000 });
  await agentPage.goto(`/agency/applications/${id}`);
  await agentPage.getByTestId("accept-offer").click();
  await agentPage.getByRole("alertdialog").getByRole("button", { name: "Accept offer" }).click();
  await expect.poll(statusOf).toBe("offer_accepted");
  await agentContext.close();
  expect(sql(`select action_key || '|' || (actor is not null)::text from public.enrollment_application_status_history where application_id = '${id}' and new_status = 'offer_accepted'`)).toBe("accept_offer|true");

  // 3. Offer accepted: Issue CoE / VoE is the primary action (it showed "No action" before). The registration is verified in PRISMS first.
  const adminAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  sql(`insert into public.enrollment_registrations(application_id, state, coe_number, created_by, lodged_at, lodged_by, verified_at, verified_by) values ('${id}', 'verified', 'COE${tag}', '${adminAuth}', now(), '${adminAuth}', now(), '${adminAuth}')`);
  await page.reload();
  await page.getByPlaceholder("Search name, email or reference").fill(`Flow${tag}`);
  await expect(row(name).getByTestId("primary-action")).toHaveAttribute("aria-label", primaryOf("offer_accepted"));
  await row(name).getByTestId("primary-action").click();
  const coe = page.getByTestId("coe-drawer");
  await expect(coe.getByTestId("coe-confirm")).toBeDisabled();
  await coe.getByTestId("coe-number").fill(`COE${tag}`);
  await coe.locator("#coe-upload").setInputFiles({ name: "CoE.pdf", mimeType: "application/pdf", buffer: PDF });
  await expect(coe.getByTestId("coe-recipient")).toContainText(agent.email);
  await expect(coe.getByTestId("coe-enrols")).toContainText("makes the application Awaiting induction");
  await expect(coe.getByTestId("coe-missing")).toHaveCount(0);
  await coe.getByTestId("coe-confirm").click();
  // the student email account drawer follows the enrolment: Skip for now (no Microsoft 365 call)
  await page.getByTestId("enrol-mailbox-close").click();
  await expect(page.getByTestId("enrol-mailbox-close")).toHaveCount(0);
  // 4. QUALIFICATION-BRIEF (owner 2026-11-27) / AWAITING-INDUCTION (owner 2026-12-07): recording the CoE / VoE makes the application Awaiting
  // induction in the same step (enrolment date = the issue date); there is no "Mark as enrolled"; then only Withdraw is left.
  await expect.poll(statusOf).toBe("awaiting_induction");
  await expect(row(name).getByTestId("status-badge")).toHaveText(wfStatusLabel("awaiting_induction"));
  // INDUCTION-NO-QUALIFICATION (owner 2026-12-17): issuing the CoE / VoE made the student's Qualification (Tentative) in the same step
  expect(sql(`select string_agg(status, ',') from public.intake_enrolments where application_id = '${id}' and archived_at is null`)).toBe("tentative");
  expect(sql(`select kind || '|' || document_number || '|' || (issued_at is not null)::text from public.enrollment_coe_documents where application_id = '${id}'`)).toBe(`coe|COE${tag}|true`);
  expect(sql(`select (h.payload->>'enrolment_date') = d.issue_date::text from public.enrollment_application_status_history h join public.enrollment_coe_documents d on d.application_id = h.application_id
    where h.application_id = '${id}' and h.new_status = 'awaiting_induction'`)).toBe("t");
  await expect(row(name).getByTestId("primary-action")).toHaveCount(0);
  if (wfMenu("awaiting_induction").menu.length) {
    await row(name).getByTestId("take-action").click();
    expect((await page.getByTestId("take-action-menu").getByRole("menuitem").allInnerTexts()).map((t) => t.trim())).toEqual(wfMenu("awaiting_induction").menu);
    await page.keyboard.press("Escape");
  } else await expect(row(name).getByTestId("take-action")).toHaveCount(0); // WITHDRAW-BEFORE-ACCEPT: no Admin move left
  await shot(page, "status-flow-enrolled");

  // 5. WITHDRAW-BEFORE-ACCEPT (owner 2026-12-18): Withdraw is the agency's or the student's, up to Offer issued; the staff menu of a submitted
  // application has no Withdraw, and the database refuses a staff withdraw.
  await row(`Flow${tag} Other`).getByTestId("take-action").click();
  await expect(page.getByTestId("take-action-menu").getByRole("menuitem", { name: wfLabel("submitted", "withdraw"), exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(sql(`select is_final::text from public.application_statuses where value = 'withdrawn'`)).toBe("true");
});

// STATUS-PER-PERSON (owner 2026-11-27): each person sees the current status and only the actions their role may take.
// INDUCTION-COMPLETES (owner 2026-12-16): the Awaiting induction student is listed first on Students with an Induction capsule (no
// "Induction (n)" button); the capsule opens the Induction drawer with that student ticked; the session form is its automatic name, start /
// end dates and 12-hour start / end times; the QR is larger and changes every 5 minutes; a student in the running session opens the form
// without a code; staff confirm them during the session: Enrollment Form Completed, Qualification In Progress; Student › Documents shows
// the Enrollment Form and the signed induction form.
test("Students › Induction: capsule for Awaiting induction (listed first), drawer with auto name and 12-hour times, larger 5-minute QR, the student joins without a code, inducted by signing in the session (Completed + In Progress), Documents shows the signed form", async ({ page, browser }) => {
  const admin = await createAdmin("induction-drawer");
  const agency = wfAgency("induction drawer");
  const tag = String(Date.now()).slice(-6);
  const name = `Ind${tag} Student`;
  const id = wfApplication(agency, "submitted", name);
  // a fixture: Awaiting induction without the CoE / VoE steps (covered by the status flow test), its Qualification Tentative (course starts today)
  sql(`select set_config('qualification.sync', 'on', false); update public.enrollment_applications set status = 'awaiting_induction' where id = '${id}'`);
  const course = `course-ind-e2e-${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
    values ('${course}', '${course}', 'ZZI${tag}', 'ZZ E2E induction course ${tag}', 'Published', 'Face to Face', '0403', '332211', 'Certificate III');
    set session_replication_role = replica;
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('${course}', public.course_intake_today(), 'ZZ E2E induction intake', 'coe') returning id)
    insert into public.intake_enrolments(intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date)
      select i.id, a.student_id, a.id, '${course}', 'CoE', 'tentative', public.course_intake_today(), public.course_intake_today(), public.course_intake_today() from i, public.enrollment_applications a where a.id = '${id}';
    set session_replication_role = origin;`);
  const studentId = sql(`select student_id from public.enrollment_applications where id = '${id}'`);
  // INDUCTION-NO-QUALIFICATION (owner 2026-12-17): a student Awaiting induction without a Qualification is listed greyed out and cannot be ticked
  const lone = wfApplication(agency, "submitted", `Ind${tag} NoQual`);
  sql(`set session_replication_role = replica; update public.enrollment_applications set status = 'awaiting_induction' where id = '${lone}'; set session_replication_role = origin;`);
  // other open sessions from earlier tests would be offered first: close them
  sql(`update public.induction_sessions set ended_at = now() where ends_at > now() and ended_at is null`);
  test.setTimeout(420_000);
  // a fresh dev server compiles the app on the first load: give it longer
  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/students");
  // no "Induction (n)" button any more; the Awaiting induction student is on the default list, first, with the Induction capsule
  await expect(page.getByTestId("students-induction")).toHaveCount(0);
  const rows = page.getByTestId("students-row");
  const mine = rows.filter({ hasText: name });
  const capsule = mine.getByTestId("students-induction-capsule");
  await expect(capsule).toBeVisible();
  // the Awaiting induction rows (with the capsule) come first, then the rest
  const flags = await rows.evaluateAll((els) => els.map((el) => !!el.querySelector("[data-testid=students-induction-capsule]")));
  expect(flags.indexOf(false) === -1 || flags.slice(flags.indexOf(false)).every((x) => !x), `Awaiting induction first: ${flags.join(",")}`).toBe(true);
  // a student with a batch or In Progress never shows Assign to batch (the capsule is only for students who need a batch)
  for (const r of await rows.all()) {
    if (await r.getByTestId("students-batch-link").count()) await expect(r.getByTestId("students-add-to-batch")).toHaveCount(0);
  }
  await shot(page, "students-induction-capsule");
  await capsule.click();
  await expect(page).toHaveURL(/\/admin\/students\?.*drawer=(%2F|\/)admin(%2F|\/)inductions/);
  const drawer = page.getByTestId("induction-drawer");
  await expect(drawer.getByTestId(`induction-tick-${id}`)).toBeChecked();
  await expect(drawer.getByTestId(`induction-tick-${lone}`)).toBeDisabled();
  await expect(drawer.getByTestId(`induction-tick-${lone}`)).not.toBeChecked();
  await expect(drawer.getByTestId(`induction-no-qualification-${lone}`)).toHaveText("Qualification missing: issue or fix the CoE first");
  await expect(drawer.locator("[data-testid^=induction-tick-]:checked")).toHaveCount(1);
  // the session form: automatic name (date · time of day), start / end dates, 12-hour start / end times, Create session (n)
  await expect(drawer.getByTestId("session-name")).toHaveValue(/^\d{1,2} [A-Z][a-z]{2} · (Morning|Afternoon|Evening) induction$/);
  await expect(drawer.getByTestId("session-start-day")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(drawer.getByTestId("session-end-day")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  for (const p of ["session-start", "session-end"]) {
    await expect(drawer.getByTestId(`${p}-ampm`)).toBeVisible();
    await expect(drawer.getByTestId(`${p}-hour`).locator("option")).toHaveCount(12);
  }
  await expect(drawer.getByTestId("induction-create")).not.toContainText(/campus|room/i);
  await expect(drawer.getByTestId("induction-create-session")).toHaveText(/Create session \(1\)/);
  const autoName = await drawer.getByTestId("session-name").inputValue();
  await shot(page, "induction-drawer-ready");
  await drawer.getByTestId("induction-create-session").click();
  const screen = drawer.getByTestId("session-screen");
  await expect(screen.getByTestId("session-qr")).toBeVisible();
  await expect(screen.getByTestId("session-title")).toHaveText(autoName);
  await expect(screen.getByTestId("session-code-every")).toHaveText("The QR code and the code change every 5 minutes.");
  // larger QR (readable from the back of the room)
  const qr = await screen.getByTestId("session-qr").boundingBox();
  expect(qr?.width ?? 0, "the QR is at least 300 px wide in the drawer").toBeGreaterThanOrEqual(300);
  await expect(screen.getByTestId("session-not-joined")).toContainText(name);
  const session = sql(`select id from public.induction_sessions where ended_at is null and ends_at > now() order by starts_at desc limit 1`);
  expect(sql(`select coalesce(name, '-') || '|' || (location_id is null and campus is null)::text || '|' || (select count(*) from public.induction_session_expected where session_id = '${session}' and application_id = '${id}')::text
    || '|' || (skyline_private.induction_window() = floor(extract(epoch from now()) / 300))::text from public.induction_sessions where id = '${session}'`), "name, no place, the ticked student, 5-minute window").toBe(`${autoName}|true|1|true`);
  await shot(page, "induction-drawer-session");
  // reopened from the capsule while the session runs: the running session with Add / Open
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await capsule.click();
  await expect(page.getByTestId("induction-running")).toContainText(autoName);
  await expect(page.getByTestId("induction-add-to-session")).toHaveText(`Add ${name} to this session`);
  await page.getByTestId("induction-add-to-session").click();
  await expect(page.getByTestId("induction-drawer")).toContainText("Already in this session.");

  // the student opens their portal: in the running session, the form opens without a code
  const studentPage = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
  const learner = await wfPortalUser(`ind-student-${tag}`, agency, "student", studentId);
  // a new browser context loads every module again from the dev server: give the first load longer
  await studentPage.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(studentPage, learner.email);
  await expect(studentPage).toHaveURL(new RegExp(`induction=${id}`), { timeout: 30_000 });
  await expect(studentPage.getByTestId("induction-code")).toHaveCount(0);
  await shot(studentPage, "induction-student-no-code");
  // ADDRESS-UNIT-EVERYWHERE: a new address picked on the induction form keeps the unit apart, and the reported address parts follow
  await playAddressSearch(studentPage, "UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000");
  await studentPage.getByTestId("induction-contact-edit").click();
  const picked = studentPage.getByTestId("induction-address_picked"), lookup = studentPage.getByTestId("induction-address_search");
  await expect(picked.or(lookup).first()).toBeVisible(); if (await picked.count()) await picked.getByText("Change", { exact: true }).click();
  await lookup.fill("200 Spencer St Mel"); await studentPage.locator("#induction-address-street-results").getByRole("option").first().click();
  await expect(picked).toContainText("Unit 801, 200 Spencer St, Melbourne VIC 3000"); await shot(studentPage, "induction-address-unit");
  if (!(await studentPage.getByTestId("induction-mobile").inputValue())) await studentPage.getByTestId("induction-mobile").fill(`0481${String(Date.now()).slice(-6)}`);
  await studentPage.getByTestId("induction-contact-save").click(); await expect(studentPage.getByTestId("induction-contact-edit")).toBeVisible({ timeout: 30_000 });
  expect(sql(`select concat_ws('|', details->>'au_line2', details->>'au_street', details->>'au_suburb', address_flat, address_street_number, address_street_name, address_building) from public.enrollment_students where id = '${studentId}'`)).toBe("Unit 801|200 Spencer St|Melbourne|Unit 801|200|Spencer St");
  await studentPage.context().close();
  // the student signs (the form itself is covered by qualification_brief): with the pass of the automatic join
  const learnerAuth = sql(`select auth_user_id from public.portal_profiles where id = '${learner.profile}'`);
  const claims = JSON.stringify({ sub: learnerAuth, role: "authenticated" });
  const templateVersion = sql(`select max(version) from public.induction_templates`);
  const signed = sql(`begin; set local role authenticated; select set_config('request.jwt.claims', '${claims}', true) is not null; select set_config('request.jwt.claim.sub', '${learnerAuth}', true) is not null;
    select coalesce(r->>'status', r::text) from (select public.induction_submit('${id}', ${templateVersion}, public.course_intake_today(),
      '{"topicsConfirmed": true, "cctvAcknowledged": true, "oshc": {"provider": "Bupa", "policyNumber": "P1", "expiry": "2099-01-01", "memberName": "Ind Student"}}'::jsonb,
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      jsonb_build_object('name', 'induction.pdf', 'content', encode(convert_to(E'%PDF-1.4\\n1 0 obj<<>>endobj\\ntrailer<<>>\\n%%EOF\\n', 'UTF8'), 'base64')),
      jsonb_build_object('name', 'oshc.pdf', 'content', encode(convert_to(E'%PDF-1.4\\n%oshc\\n%%EOF\\n', 'UTF8'), 'base64')), null,
      jsonb_build_object('sessionId', j->>'sessionId', 'pass', j->>'pass'), null) r
      from (select public.induction_session_join() j) x) y; commit;`).split("\n").pop();
  // INDUCTION-SIGN-COMPLETES (owner 2026-12-17): signing during the session inducts the student at once (no staff confirmation);
  // INDUCTION-SETUP-COMPLETE (owner 2026-12-21): it is Signed, setup pending until the payment and training plans are done (own test)
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`), `signed, setup pending (${signed})`).toBe("awaiting_induction");
  expect(sql(`select (completed_at is null)::text from public.application_inductions where application_id = '${id}'`)).toBe("true");
  await page.getByTestId("induction-open-session").first().click();
  await expect.poll(() => sql(`select a.status || '|' || e.status from public.enrollment_applications a join public.intake_enrolments e on e.application_id = a.id where a.id = '${id}'`), { timeout: 30_000 })
    .toBe("awaiting_induction|tentative");
  expect(sql(`select method || '|' || (campus is null)::text from public.application_inductions where application_id = '${id}'`)).toBe("session|true");
  await shot(page, "induction-confirmed-in-session");
  await page.getByTestId("session-end").click();
  await expect(page.getByTestId("session-review")).toContainText("Everyone is done.");
  await page.getByTestId("session-close").click();
  await expect(page.getByTestId("induction-past")).toContainText(autoName.split(" · ")[0]);
  // Student › Documents: the submitted Enrollment Form and the signed induction form, read-only (no in-person copy since INDUCTION-SIGN-COMPLETES)
  await page.goto(`/admin/students?student=${studentId}&tab=documents`);
  const forms = page.getByTestId("student-forms");
  await expect(forms.getByTestId("student-form-application")).toHaveCount(1);
  await expect(forms.getByTestId("student-form-inductions")).toContainText("Induction form (signed");
  await expect(forms.getByTestId("student-form-inductions")).not.toContainText("Induction form (completed in person");
  await shot(page, "student-documents-forms");
  await forms.getByTestId("student-form-induction-view").first().click();
  await expect(page.getByTestId("induction-document")).toBeVisible();
  // the retired page address: the Students screen with the drawer open; no Inductions menu item
  await page.goto("/admin/inductions");
  await expect(page).toHaveURL(/\/admin\/students\?drawer=\/admin\/inductions/);
  await expect(page.getByTestId("induction-drawer")).toBeVisible();
  await expect(page.locator('nav a[href$="/admin/inductions"]')).toHaveCount(0);

  // INDUCTIONS-PAGE (owner 2026-12-18): LMS › Inductions lists the session (12-hour times, status, students, created by); it opens in a drawer
  // with its students; the student's induction date is corrected there (a new stored copy of the form); an Admin moves the session (logged)
  await expect(page.locator('nav a[href$="/admin/lms/inductions"]')).toHaveCount(1);
  // INDUCTIONS-MENU-PLACE (owner 2026-12-21): LMS › Inductions sits right after Attendance (and is found by Find a page).
  // HOURS-DELIVERED-REMOVED (owner 2026-12-23): Hours delivered is gone from the menu; the item after Inductions is now Reschedule.
  const menuOrder = await page.locator("nav a").evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
  const at = (route: string) => menuOrder.indexOf(route);
  expect(at("/admin/lms/inductions"), menuOrder.join(" | ")).toBe(at("/admin/lms/attendance") + 1);
  expect(at("/admin/lms/hours-delivered"), menuOrder.join(" | ")).toBe(-1);
  expect(menuOrder[at("/admin/lms/inductions") + 1], menuOrder.join(" | ")).toMatch(/^\/admin\/lms\/resched/);
  await page.getByLabel("Search navigation").fill("Inductions");
  await expect(page.getByRole("list", { name: "Search results" }).getByRole("link", { name: /Inductions/ }).first()).toBeVisible();
  await page.getByLabel("Search navigation").fill("");
  // The old Hours delivered address (a bookmark) opens LMS.
  await page.goto("/admin/lms/hours-delivered");
  await expect(page).toHaveURL(/\/admin\/lms$/);
  await page.goto("/admin/lms/inductions");
  const srow = page.locator(`[data-testid="inductions-row"][data-session="${session}"]`);
  await expect(srow).toContainText(autoName);
  await expect(srow).toHaveAttribute("data-status", "finished");
  await expect(srow).toContainText(/\d{1,2}:\d{2} (AM|PM) – \d{1,2}:\d{2} (AM|PM)/);
  await shot(page, "inductions-page");
  await srow.click();
  await expect(page).toHaveURL(new RegExp(`/admin/lms/inductions\\?open=${session}`));
  const sd = page.getByTestId("induction-session-drawer");
  const stu = sd.getByTestId("induction-session-student").filter({ hasText: name });
  await expect(stu).toHaveAttribute("data-status", "attended");
  await expect(sd.getByTestId("induction-tile-attended")).toContainText("1");
  await expect(stu.getByTestId("induction-session-form")).toBeVisible();
  await stu.getByTestId("induction-session-dates").click();
  const signedOn = stu.getByTestId("induction-date-signed_on");
  await signedOn.getByTestId("induction-date-edit").click();
  const yesterday = sql(`select (public.course_intake_today() - 1)::text`);
  await signedOn.getByTestId("induction-date-input").fill(yesterday);
  await signedOn.getByTestId("induction-date-reason").fill("E2E signed the day before");
  await signedOn.getByTestId("induction-date-save").click();
  await expect(stu.getByTestId("induction-dates-log")).toContainText("E2E signed the day before", { timeout: 60_000 });
  expect(sql(`select s.signed_on::text || '|' || s.revision || '|' || (select count(*) from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
    where e.application_id = s.application_id and d.kind = 'induction' and d.file_name like '%-r' || s.revision || '.pdf') from public.application_induction_submissions s where s.application_id = '${id}'`),
    "the new date, the next revision and its re-made stored copy of the form").toBe(`${yesterday}|2|1`);
  await shot(page, "inductions-student-date-edited");
  // INDUCTION-MOVE (owner 2026-12-21): a session that has run keeps its date (Edit session greyed out); Change date moves the student to a
  // session on the new date (made for it, Finished and backdated); the old session is left with No students and can then be deleted
  await sd.getByTestId("induction-session-menu").click();
  await expect(sd.getByTestId("induction-session-edit")).toBeDisabled();
  await expect(sd.getByTestId("induction-session-delete")).toBeDisabled();
  await sd.getByTestId("induction-session-menu").click();
  await stu.getByTestId("induction-student-change-date").click();
  const panel = stu.getByTestId("change-date-panel");
  const earlier = sql(`select (public.course_intake_today() - 3)::text`);
  await panel.getByTestId("change-date-day").fill(earlier);
  await panel.getByTestId("change-date-start").fill("10:00");
  await panel.getByTestId("change-date-end").fill("12:00");
  await panel.getByTestId("change-date-new").locator("input").check(); // a session already that day (an earlier run) is preselected when it overlaps
  await expect(panel.getByTestId("change-date-new")).toContainText("made as Finished");
  await panel.getByTestId("change-date-reason").fill("E2E induction held three days earlier");
  if (await panel.getByTestId("change-date-early").isVisible()) await panel.getByTestId("change-date-early-ok").check();
  await shot(page, "inductions-change-date");
  await panel.getByTestId("change-date-save").click();
  await expect(sd.getByTestId("induction-session-empty")).toBeVisible({ timeout: 60_000 });
  expect(sql(`select i.inducted_on::text || '|' || s.backdated || '|' || (s.ended_at is not null)::text || '|' || (s.id <> '${session}')::text
    from public.application_inductions i join public.induction_sessions s on s.id = i.session_id where i.application_id = '${id}'`),
    "the induction date moved with the student into a new, finished, backdated session").toBe(`${earlier}|true|true|true`);
  expect(sql(`select (starts_at at time zone 'Australia/Melbourne')::date::text from public.induction_sessions where id = '${session}'`), "the old session keeps its date").not.toBe(earlier);
  await sd.getByTestId("induction-session-menu").click();
  await sd.getByTestId("induction-session-delete").click();
  await expect(sd).toHaveCount(0);
  expect(sql(`select count(*)::text from public.induction_sessions where id = '${session}'`)).toBe("0");
  await shot(page, "inductions-session-deleted");
  // INDUCTION-SESSIONS-PAGE: past sessions come 25 at a time (Load more); search runs in the database and finds an older one
  const pageTag = String(Date.now()).slice(-6);
  sql(`insert into public.induction_sessions(starts_at, ends_at, ended_at, started_by, started_by_name, name)
    select now() - (n || ' days')::interval, now() - (n || ' days')::interval + interval '1 hour', now() - (n || ' days')::interval + interval '1 hour',
           (select started_by from public.induction_sessions limit 1), 'E2E Admin (Admin)', 'ZZ page ${pageTag} ' || n from generate_series(40, 69) n`);
  await page.reload(); // rows written by SQL behind the page: read the page again
  await expect(page.getByTestId("inductions-load-more")).toBeVisible({ timeout: 30_000 });
  const pastRows = page.getByTestId("inductions-group-past").getByTestId("inductions-row");
  await expect(pastRows).toHaveCount(25);
  await page.getByTestId("inductions-load-more").click();
  await expect.poll(() => pastRows.count()).toBeGreaterThan(25);
  await shot(page, "inductions-load-more");
  await page.getByTestId("inductions-search").fill(`ZZ page ${pageTag} 69`);
  await expect(pastRows).toHaveCount(1, { timeout: 15_000 });
  await expect(pastRows.first()).toContainText(`ZZ page ${pageTag} 69`);
});

// MESSAGE-OVER-DRAWER (owner 2026-12-16): Message on the student drawer opens Messages as a drawer stacked on top; the student stays in the
// address; closing Messages returns to the same student drawer and tab; the Messages drawer fits (Close and Send fully visible).
test("Message from the student drawer: Messages stacks on top, fits, closes back to the same student and tab", async ({ page }) => {
  const admin = await createAdmin("msg-drawer");
  const tag = String(Date.now()).slice(-6);
  const agency = wfAgency("message drawer");
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email, phone) values ('${agency}', 'Msg${tag} Student', 'msg${tag}@blackhole.postmarkapp.com', '0412' || lpad('${tag}', 6, '0')) returning id`).split("\n")[0];
  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/students?student=${student}`);
  const panel = page.getByTestId("student-panel");
  await expect(panel).toBeVisible();
  await panel.getByTestId("folder-payments").click();
  const before = new URL(page.url()).search;
  await panel.getByTestId("message-student").click();
  const messages = page.getByTestId("comm-popup");
  await expect(messages).toBeVisible();
  await expect(panel, "the student drawer stays open under Messages").toBeVisible();
  expect(new URL(page.url()).searchParams.get("student")).toBe(student);
  expect(new URL(page.url()).searchParams.get("messages")).toBeTruthy();
  // everything fits in the window: Close, Send and the subject field end inside it
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
    await page.setViewportSize(size);
    for (const id of ["comm-popup-close", "comm-send"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, `${id} at ${size.width}px`).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0), `${id} inside ${size.width}px`).toBeLessThanOrEqual(size.width);
    }
    const subject = page.getByTestId("comm-subject");
    if (await subject.count()) { const b = await subject.boundingBox(); expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(size.width); }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "message-over-student-drawer");
  await page.getByTestId("comm-popup-close").click();
  await expect(messages).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(new URL(page.url()).search).toBe(before);
  // Escape closes Messages only
  await panel.getByTestId("message-student").click();
  await expect(messages).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(messages).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(new URL(page.url()).search).toBe(before);
});

test("status per person: agent and student see the current status and only their own actions; no staff menu", async ({ page }) => {
  const agency = wfAgency("per-person");
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/${agency}/agreement.pdf')`);
  const agent = await wfPortalUser("pp-agent", agency, "agent");
  // fixtures: drafts moved straight to the status (the submit checks are tested elsewhere)
  const moveTo = (app: string, status: string) => sql(`begin; set local session_replication_role = replica; update public.enrollment_applications set status = '${status}', submitted_at = now() where id = '${app}'; commit;`);
  const id = wfApplication(agency, "draft", `Pp${agent.local.slice(-6)} Student`, { created_by: agent.profile, assigned_agent_id: agent.profile });
  moveTo(id, "under_review");
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
  await page.goto(`/agency/applications/${id}`);
  const panel = page.getByTestId("status-now");
  await expect(panel.getByTestId("status-badge")).toHaveText(wfStatusLabel("under_review"));
  await expect(panel.getByTestId("status-now-none")).toBeVisible();
  await expect(page.getByTestId("take-action")).toHaveCount(0);
  await expect(page.getByTestId("offer-banner")).toHaveCount(0);
  await signOutEverywhere(page);

  const student = await createStudentLogin("pp-student");
  const own = wfApplication(student.agency, "draft", "Pp Own Student", { student_id: student.student });
  moveTo(own, "submitted");
  await signInThroughTheForm(page, student.email);
  await expect(page).toHaveURL(/\/(agency|portal)/, { timeout: 30_000 });
  await page.goto(`/agency/applications/${own}`);
  const mine = page.getByTestId("status-now");
  await expect(mine.getByTestId("status-badge")).toHaveText(wfStatusLabel("submitted"));
  await expect(mine.getByTestId("status-now-actions")).toContainText("Withdraw");
  await expect(page.getByTestId("take-action")).toHaveCount(0);
});

test("AGENCY-RESUBMIT + STATUS-DROPDOWN-DRAWERS: the consultant sends an Action required to the student; every status dropdown opens the Action required drawer and offers only the next steps", async ({ page }) => {
  const agency = wfAgency("resubmit");
  const agent = await wfPortalUser("resubmit-agent", agency, "agent");
  const name = `Resub${agent.local.slice(-6)} Student`;
  const id = wfApplication(agency, "action_required", name, { created_by: agent.profile, assigned_agent_id: agent.profile });
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
  // The consultant never gets a Resubmit button: the list, the banner and Review all send it to the student.
  await page.goto(`/agency/applications/${id}`);
  await expect(page.getByTestId("action-required-banner")).toBeVisible();
  await expect(page.getByTestId("resubmit-application")).toHaveText(/Send to student to review and sign/);
  await page.getByTestId("resubmit-application").click();
  await expect(page).toHaveURL(/stage=review/);
  // This fixture has no answers yet: the footer asks for the missing parts first, then sends it to the student (never a Resubmit for the consultant).
  await expect(page.getByTestId("one-page-next")).toBeVisible();
  await expect(page.getByRole("button", { name: /Resubmit/ })).toHaveCount(0);
  await shot(page, "agency-resubmit-send-to-student");
  // The database lets only the student resubmit (APPLICATION-STUDENT-SIGNS); the screen never offers the consultant that call.
  const agentClient = await signedInClient(agent.email);
  expect((await agentClient.rpc("portal_application_resubmit", { p_application: id, p_note: "Fixed", p_consent: null })).error?.message).toMatch(/Only the student can sign and resubmit/);
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("action_required");

  // Staff: Action required waits on the student (only Reject, with the hint: staff never withdraw, WITHDRAW-BEFORE-ACCEPT); Submitted offers Action required and Issue offer letter.
  const admin = await createAdmin("status-drawers");
  await page.context().clearCookies();
  await page.evaluate(() => window.localStorage.clear());
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/applications/${id}`);
  await page.getByTestId("status-select").first().click();
  const menu = page.getByTestId("take-action-menu");
  await expect(menu.getByTestId("status-select-hint")).toHaveText("Waiting on the student to resubmit");
  expect(await menu.getByRole("menuitem").allInnerTexts()).toEqual([wfLabel("action_required", "reject")]);
  await page.keyboard.press("Escape");
  sql(`begin; set local session_replication_role = replica; update public.enrollment_applications set status = 'submitted' where id = '${id}'; commit;`);
  await page.goto(`/admin/applications/${id}`);
  await page.getByTestId("status-select").first().click();
  const items = await menu.getByRole("menuitem").allInnerTexts();
  expect(items.slice(0, 2).sort()).toEqual([wfLabel("submitted", "action_required"), wfLabel("submitted", "issue_offer")].sort());
  expect(items.join("|")).not.toMatch(/not from here|Active\b(?! \()|Withdraw|Inactive/);
  // Action required from the badge opens the reason drawer, never a direct change.
  await menu.getByRole("menuitem", { name: wfLabel("submitted", "action_required"), exact: true }).click();
  const drawer = page.getByTestId("reason-dialog");
  await expect(drawer).toBeVisible();
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("submitted");
  await expect(drawer.getByTestId("reason-confirm")).toBeDisabled();
  await choose(drawer.getByTestId("reason-select"), { index: 1 });
  await drawer.getByTestId("reason-confirm").click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId("status-select").first()).toHaveAttribute("data-status", "action_required");
  await expect(page.getByText(new RegExp(`is now ${wfStatusLabel("action_required")}\\.`)).first()).toBeVisible();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("action_required");
  await shot(page, "status-dropdown-action-required");

  // ONE-STATUS-CONTROL: the Students page Enrollment Form column uses the same dropdown on the row (no expanding, no status items in ⋯):
  // the same drawer, only the valid steps, never Active; on success the drawer closes and the row shows the new status.
  sql(`begin; set local session_replication_role = replica; update public.enrollment_applications set status = 'submitted' where id = '${id}'; commit;`);
  await page.goto("/admin/students");
  await page.getByLabel("Search students").fill(name);
  const rowSelect = page.getByTestId("status-select").first();
  await expect(rowSelect).toHaveAttribute("data-status", "submitted", { timeout: 30_000 });
  await rowSelect.click();
  const options = await menu.getByRole("menuitem").allInnerTexts();
  expect(options.join("|")).not.toMatch(/not from here|Withdraw|Inactive/);
  expect(options.map((o) => o.trim())).not.toContain(wfStatusLabel("active"));
  await menu.getByRole("menuitem", { name: wfLabel("submitted", "action_required"), exact: true }).click();
  const rowDrawer = page.getByTestId("reason-dialog");
  await expect(rowDrawer).toBeVisible();
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("submitted");
  await choose(rowDrawer.getByTestId("reason-select"), { index: 1 });
  await rowDrawer.getByTestId("reason-confirm").click();
  await expect(rowDrawer).toHaveCount(0);
  await expect(page.getByTestId("status-select").first()).toHaveAttribute("data-status", "action_required");
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("action_required");
  await shot(page, "students-row-status-drawer");
  // The ⋯ menu has no status items any more.
  await page.getByTestId("students-row-menu").first().click();
  await expect(page.getByRole("menuitem", { name: /Change Enrollment Form status/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

// STUDENT-TO-SIGN-PILL (owner 2026-12-21): a draft sent to the student reads "Student to sign" (one compact pill, its own colour, pen icon,
// tooltip) on All applications, the application page, the Students row and the agency portal; the student reads "Waiting for your
// signature". Take back -> Draft everywhere; the student signs -> Submitted everywhere. The Students row: no "No enrollment form yet",
// no Assign to batch for an applicant, not counted under No batch, no "enrolled" wording.
test("AWAITING-STUDENT-SIGNATURE-STATUS / STUDENT-TO-SIGN-PILL: a draft sent to the student reads Student to sign everywhere (one line), the student reads Waiting for your signature; Take back -> Draft; signed -> Submitted", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const agency = wfAgency("awaitsig");
  const agent = await wfPortalUser("awaitsig-agent", agency, "agent");
  const tag = agent.local.slice(-6);
  const make = (label: string) => {
    const name = `Await${tag} ${label}`;
    const email = `await.${tag}.${label.toLowerCase()}@example.test`;
    const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values (${q(agency)}, ${q(name)}, ${q(email)}) returning id`).split("\n")[0];
    wfAvetmissStudent(student, name);
    const id = wfApplication(agency, "draft", name, { created_by: agent.profile, assigned_agent_id: agent.profile, student_id: student, student_email: email,
      data: JSON.stringify({ values: { study_reason: "12" } }) });
    // The hand-off the agent's Send makes (the lab sends no invitation email): the status follows by itself, with a history line.
    sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at, sent_by) values ('${id}', 'with_student', now(), (select auth_user_id from public.portal_profiles where id = '${agent.profile}'))`);
    return { name, student, id };
  };
  const signs = make("Signs"), back = make("Back");
  const statusOf = (id: string) => sql(`select status from public.enrollment_applications where id = '${id}'`);
  expect(statusOf(signs.id)).toBe("awaiting_student_signature");
  expect(sql(`select count(*) from public.enrollment_application_status_history where application_id = '${signs.id}' and new_status = 'awaiting_student_signature'`)).toBe("1");
  const learner = await wfPortalUser("awaitsig-student", agency, "student", signs.student);
  /** One compact pill: its words on one line, not stretched to the column. */
  const oneLine = async (pill: import("@playwright/test").Locator) => {
    const box = (await pill.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(30);
    const cell = (await pill.evaluate((el) => (el.closest("td") ?? el.parentElement!).getBoundingClientRect().width));
    expect(box.width).toBeLessThan(Math.max(cell - 8, 140));
  };

  const admin = await createAdmin("awaitsig");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // All applications: the pill (chevron for Resend link) on one line, with its tooltip; the filter lists it as Student to sign.
  await page.goto(`/admin/applications`);
  await page.getByPlaceholder("Search name, email or reference").fill(`Await${tag}`);
  const appRow = (name: string) => page.locator("tr", { hasText: name });
  const listPill = appRow(signs.name).getByTestId("row-awaiting-signature").getByTestId("status-badge");
  await expect(listPill).toHaveText("Student to sign");
  await expect(listPill).toHaveAttribute("title", "Sent to the student \u2013 waiting for them to review and sign");
  await expect(listPill.locator("i.ri-quill-pen-line")).toHaveCount(1);
  await oneLine(listPill);
  await shot(page, "student-to-sign-all-applications");
  await choose(page.getByLabel("Filter by status").first(), "awaiting_student_signature");
  await expect(page.getByRole("link", { name: signs.name, exact: true })).toBeVisible({ timeout: 30_000 });
  // The application page: a plain pill (no staff move from it), no dropdown.
  await page.goto(`/admin/applications/${signs.id}`);
  const badge = page.locator(`[data-testid="status-badge"][data-status="awaiting_student_signature"]`).first();
  await expect(badge).toHaveText("Student to sign");
  await expect(page.getByTestId("status-select")).toHaveCount(0);
  await shot(page, "awaiting-student-signature-badge");
  // The Students row: the same pill; the Batch column says nothing about a missing form; no Assign to batch; not under No batch.
  await page.goto(`/admin/students`);
  await page.getByLabel("Search students").fill(signs.name);
  const studentRow = page.getByTestId("students-row").filter({ hasText: signs.name });
  const rowPill = studentRow.locator('[data-testid="status-badge"][data-status="awaiting_student_signature"]');
  await expect(rowPill).toHaveText("Student to sign");
  await oneLine(rowPill);
  await expect(studentRow).not.toContainText("No enrollment form yet");
  await expect(studentRow.getByTestId("students-add-to-batch")).toHaveCount(0);
  await expect(studentRow).toContainText("No Qualification yet");
  expect(await studentRow.innerText()).not.toMatch(/enrol(l)?ed|enrolment/i);
  await expect(studentRow.locator('[title="Batch is assigned after CoE/VoE"]')).toHaveText("\u2014");
  await shot(page, "student-to-sign-students-row");
  await page.getByTestId("filter-nointake").click();
  await expect(studentRow).toHaveCount(0);
  // The database never lets staff set it or move out of it by hand.
  const adminClient = await signedInClient(admin.email);
  expect((await adminClient.rpc("portal_set_application_status", { p_application_id: signs.id, p_status: "withdrawn", p_note: "x" })).error?.message).toMatch(/changes by itself/);

  // The agent: the same pill on the list and the page; view-only with Take back and the hint.
  const agentContext = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` });
  const agentPage = await agentContext.newPage();
  await signInThroughTheForm(agentPage, agent.email);
  await expect(agentPage).toHaveURL(/\/agency/, { timeout: 30_000 });
  await agentPage.goto("/agency/applications");
  const agentPill = agentPage.locator("tr", { hasText: signs.name }).getByTestId("row-awaiting-signature").getByTestId("status-badge");
  await expect(agentPill).toHaveText("Student to sign");
  await oneLine(agentPill);
  await shot(agentPage, "student-to-sign-agency-list");
  await agentPage.goto(`/agency/applications/${signs.id}`);
  await expect(agentPage.locator('[data-testid="status-badge"][data-status="awaiting_student_signature"]').first()).toHaveText("Student to sign");
  await expect(agentPage.getByTestId("handoff-strip-hint")).toHaveText("Sent to the student to review and sign.");
  await expect(agentPage.getByTestId("handoff-strip-state")).toHaveText("Student to sign");
  await shot(agentPage, "student-to-sign-agency-detail");

  // The student: their own wording and the Review and sign enrolment form button.
  const studentContext = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` });
  const studentPage = await studentContext.newPage();
  await signInThroughTheForm(studentPage, learner.email);
  await expect(studentPage).toHaveURL(/\/agency/, { timeout: 30_000 });
  await studentPage.goto("/agency/applications");
  const notice = studentPage.getByRole("button", { name: "I have read this notice" });
  await notice.waitFor({ timeout: 20_000 }).then(() => notice.click(), () => undefined);
  await expect(notice).toHaveCount(0);
  const mine = studentPage.locator("tr", { hasText: signs.name });
  await expect(mine.getByTestId("row-awaiting-signature")).toContainText("Waiting for your signature");
  await expect(mine.getByTestId("applicant-action")).toHaveText("Review and sign enrolment form");
  await shot(studentPage, "student-to-sign-student-portal");

  // Take back (the agent): Draft everywhere.
  const agentClient = await signedInClient(agent.email);
  expect((await agentClient.rpc("portal_application_take_back", { p_application: back.id })).error).toBeNull();
  expect(statusOf(back.id)).toBe("draft");
  await page.goto(`/admin/applications`);
  await page.getByPlaceholder("Search name, email or reference").fill(`Await${tag}`);
  await expect(appRow(back.name).getByTestId("status-badge").first()).toHaveText("Draft");
  await expect(appRow(back.name).getByTestId("row-awaiting-signature")).toHaveCount(0);
  await agentPage.goto("/agency/applications");
  await expect(agentPage.locator("tr", { hasText: back.name }).getByTestId("status-badge").first()).toHaveText("Draft");

  // The student signs (the signed path's last step, as after skyline_private.student_sign): Submitted everywhere.
  sql(`select skyline_private.application_finalize(${q(signs.id)}, (select auth_user_id from public.portal_profiles where id = '${learner.profile}'), ${q(signs.name)}, 'submit', ${q(`e2e-${signs.id}`)}, '[]'::jsonb)`);
  expect(statusOf(signs.id)).toBe("submitted");
  await page.goto(`/admin/applications`);
  await page.getByPlaceholder("Search name, email or reference").fill(`Await${tag}`);
  await expect(appRow(signs.name).getByTestId("status-badge").first()).toHaveText("Submitted");
  await page.goto(`/admin/students`);
  await page.getByLabel("Search students").fill(signs.name);
  await expect(studentRow.getByTestId("status-badge").first()).toHaveText("Submitted");
  await agentPage.goto("/agency/applications");
  await expect(agentPage.locator("tr", { hasText: signs.name }).getByTestId("status-badge").first()).toHaveText("Submitted");
  await studentPage.goto("/agency/applications");
  await expect(mine.getByTestId("status-badge").first()).toHaveText("Submitted");
  await agentContext.close();
  await studentContext.close();
});

// SIGN-BUTTON-AWAITING (owner 2026-12-22): a student who got the "complete your signing" email found no Sign button: the page took
// Draft – Awaiting Student Signature for signed. Now: unsigned (Next: sign up to Sign and submit, Edit on the cards); signed, with the
// consultant, a change asked or the guardian to sign: no Sign, no Edit, and a line saying why. Draft and Action required as before.
test("SIGN-BUTTON-AWAITING: the student signs an application sent to them (Draft – Awaiting Student Signature); signed / with the consultant / change asked / guardian: no Sign, each says why; draft and Action required as before", async ({ page, browser }) => {
  test.setTimeout(300_000);
  // 1. Complete: the application the Logi test filled (documents read) and sent, with the student's login.
  const logi = sql(`select a.id || '|' || a.student_id || '|' || a.agency_id || '|' || p.auth_user_id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
    join public.portal_profiles p on p.id = a.created_by where s.email like 'logi-student.%' order by a.created_at desc limit 1`).split("|");
  expect(logi.length, "the Logi test made a complete application first").toBe(4);
  const [full, fullStudent, fullAgency, fullAgent] = logi;
  sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at, sent_by) values ('${full}', 'with_student', now(), '${fullAgent}')
    on conflict (application_id) do update set state = 'with_student', sent_at = now(), signed_at = null, submitted_at = null`);
  expect(sql(`select status from public.enrollment_applications where id = '${full}'`)).toBe("awaiting_student_signature");
  const fullLogin = await wfPortalUser("signbtn-full", fullAgency, "student", fullStudent);

  const studentPage = async (email: string) => {
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` });
    const p = await context.newPage();
    await signInThroughTheForm(p, email);
    await expect(p).toHaveURL(/\/agency/, { timeout: 30_000 });
    return { p, context };
  };
  const dismissNotice = async (p: import("@playwright/test").Page) => {
    const notice = p.getByRole("button", { name: "I have read this notice" });
    await notice.waitFor({ timeout: 15_000 }).then(() => notice.click(), () => undefined);
  };
  {
    const { p, context } = await studentPage(fullLogin.email);
    await p.goto(`/agency/applications/${full}`);
    await dismissNotice(p);
    await expect(p.getByTestId("handoff-student-message")).toHaveText("Check each part below and press Edit to change anything. When everything is correct, press Next: sign.");
    await expect(p.getByTestId("application-cards")).toBeVisible({ timeout: 30_000 });
    await expect(p.getByTestId("card-edit").first()).toBeVisible();
    await expect(p.getByText("Submitted and read-only")).toHaveCount(0);
    const next = p.getByTestId("one-page-next");
    await expect(next).toBeVisible();
    await shot(p, "sign-button-awaiting-cards");
    // Every card complete: the button is Next: sign, and it reaches the sign page with Sign and submit.
    await expect(next).toHaveText(/Next: sign/);
    await next.click();
    await expect(p.getByTestId("one-page-sign")).toBeVisible();
    await expect(p.getByTestId("submit-application")).toHaveText(/Sign and submit/);
    await expect(p.getByTestId("submit-application")).toBeDisabled(); // until the declarations are ticked and the signature drawn
    await shot(p, "sign-button-awaiting-sign-page");
    await context.close();
  }

  // 2. One student, an application in each other state.
  const agency = wfAgency("signbtn");
  const agent = await wfPortalUser("signbtn-agent", agency, "agent");
  const agentAuth = sql(`select auth_user_id from public.portal_profiles where id = '${agent.profile}'`);
  const tag = agent.local.slice(-6);
  const name = `Signbtn${tag} Student`;
  const email = `signbtn.${tag}@example.test`;
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values (${q(agency)}, ${q(name)}, ${q(email)}) returning id`).split("\n")[0];
  wfAvetmissStudent(student, name);
  const app = (status: string) => wfApplication(agency, status, name, { created_by: agent.profile, assigned_agent_id: agent.profile, student_id: student, student_email: email,
    data: JSON.stringify({ values: { study_reason: "12" } }) });
  const handoff = (id: string, state: string, note: string | null = null) =>
    sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at, sent_by, change_note, change_requested_at) values ('${id}', '${state}', now(), '${agentAuth}', ${note ? q(note) : "null"}, ${note ? "now()" : "null"})`);
  const awaiting = app("draft"); handoff(awaiting, "with_student");
  const actionRequired = app("action_required"); handoff(actionRequired, "with_student");
  const withAgent = app("draft"); handoff(withAgent, "with_agent");
  const changeAsked = app("draft"); handoff(changeAsked, "change_requested", "Change the intake");
  const guardian = app("draft"); handoff(guardian, "with_student");
  sql(`update skyline_private.application_handoffs set state = 'waiting_guardian', signed_at = now() where application_id = '${guardian}'`);
  const signed = app("submitted");
  expect(sql(`select status from public.enrollment_applications where id = '${awaiting}'`)).toBe("awaiting_student_signature");
  expect(sql(`select status from public.enrollment_applications where id = '${actionRequired}'`)).toBe("action_required");
  const learner = await wfPortalUser("signbtn-student", agency, "student", student);
  const { p, context } = await studentPage(learner.email);
  const open = async (id: string) => {
    await p.goto(`/agency/applications/${id}`);
    await dismissNotice(p);
    await expect(p.getByTestId("application-cards")).toBeVisible({ timeout: 30_000 });
  };
  // Unsigned and with the student (Draft – Awaiting Student Signature, Action required): the way to sign is there, with Edit.
  for (const id of [awaiting, actionRequired]) {
    await open(id);
    await expect(p.getByTestId("handoff-student-message")).toContainText("press Next: sign");
    await expect(p.getByTestId("card-edit").first()).toBeVisible();
    await expect(p.getByTestId("one-page-next")).toBeVisible(); // "Finish N parts first" on this half-filled fixture, then Next: sign
    await expect(p.getByText("Submitted and read-only")).toHaveCount(0);
  }
  // Cannot sign: no Sign path, no Edit, and the line that says why.
  const blocked: Array<[string, string]> = [
    [withAgent, "Your consultant is making changes. You will get an email when it is ready for you to sign."],
    [changeAsked, "You asked your consultant: “Change the intake”. They will send it back to you to sign."],
    [guardian, "You have signed. It is submitted once your parent or guardian signs."],
  ];
  for (const [id, message] of blocked) {
    await open(id);
    await expect(p.getByTestId("handoff-student-message")).toHaveText(message);
    await expect(p.getByTestId("one-page-next")).toHaveCount(0);
    await expect(p.getByTestId("submit-application")).toHaveCount(0);
    await expect(p.getByTestId("card-edit")).toHaveCount(0);
    await expect(p.getByText("Submitted and read-only")).toHaveCount(0);
  }
  await shot(p, "sign-button-awaiting-guardian");
  // Signed and submitted (no hand-off): locked, saying so, as before.
  await open(signed);
  await expect(p.getByText("Submitted and read-only. Contact SLIT admissions if a correction is required.")).toBeVisible();
  await expect(p.getByTestId("one-page-next")).toHaveCount(0);
  await expect(p.getByTestId("card-edit")).toHaveCount(0);
  await context.close();

  // The consultant: a draft they are filling stays editable (Edit on the cards), no lock line.
  await signInThroughTheForm(page, agent.email);
  await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
  await page.goto(`/agency/applications/${awaiting}`);
  await expect(page.getByTestId("application-cards")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("card-edit").first()).toBeVisible();
  await expect(page.getByText("Submitted and read-only")).toHaveCount(0);
});

test("Settings › Application statuses: an admin renames a status (live everywhere, audited), the automatic moves are locked, reasons per status", async ({ page }) => {
  const admin = await createAdmin("status-settings");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/settings/application-statuses");
  await expect(page.getByTestId("status-row")).toHaveCount(Number(sql("select count(*) from public.application_statuses")));
  const label = page.locator('[data-testid=status-row][data-key="withdrawn"]').getByTestId("status-label");
  const original = wfStatusLabel("withdrawn");
  await label.fill("Withdrawn by request");
  await label.blur();
  await expect.poll(() => wfStatusLabel("withdrawn")).toBe("Withdrawn by request");
  await expect(page.locator('[data-testid=status-row][data-key="submitted"]').getByTestId("status-active")).toBeDisabled();
  await page.getByTestId("status-settings-tabs").getByRole("radio", { name: "Transitions" }).click();
  await expect(page.locator('[data-testid=transition-row][data-action="accept_offer"]').getByTestId("transition-active")).toBeDisabled();
  await page.getByTestId("status-settings-tabs").getByRole("radio", { name: "Reasons" }).click();
  await expect(page.locator('[data-testid=reason-group][data-status="rejected"]').getByTestId("reason-row").last()).toContainText("");
  await page.getByTestId("status-settings-tabs").getByRole("radio", { name: "Statuses" }).click();
  await page.getByTestId("status-history-link").click();
  await expect(page.getByTestId("status-history")).toContainText("Withdrawn by request");
  await shot(page, "status-settings");
  sql(`update public.application_statuses set label = '${original.replace(/'/g, "''")}' where value = 'withdrawn'`);
});

test("status workflow: an offer letter is uploaded and sent to the agent who started the application; the agent accepts it", async ({ page, browser }) => {
  const admin = await createAdmin("wf-loo-upload");
  const agency = wfAgency("workflow upload");
  const agent = await wfPortalUser("wf-agent", agency, "agent");
  const name = `WFU${agent.local.slice(-6)} Student`;
  const id = wfApplication(agency, "submitted", name, { created_by: agent.profile, assigned_agent_id: agent.profile });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // Review: the staff action bar with the status, what comes next and Take action.
  await page.goto(`/admin/applications/${id}?stage=review`);
  const bar = page.getByTestId("staff-review-bar");
  await expect(bar.getByTestId("status-hint")).toHaveText(wfStatusHint("submitted"));
  await bar.getByTestId("take-action").click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: "Issue offer letter" }).click();
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-recipient")).toContainText("Agent");
  await expect(drawer.getByTestId("offer-recipient")).toContainText(agent.email);
  await drawer.getByTestId("offer-mode").getByRole("radio", { name: "Upload letter" }).click();
  await drawer.locator("#offer-upload").setInputFiles({ name: "Signed LOO.pdf", mimeType: "application/pdf", buffer: PDF });
  await drawer.getByLabel(/Message/).fill("Welcome to Skyline");
  // Review has open items (the fixture has no answers): Send needs an admin override note.
  await expect(drawer.getByTestId("offer-review-issues")).toBeVisible();
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await drawer.getByLabel(/Note to issue anyway/).fill("Documents checked by phone");
  await shot(page, "workflow-offer-upload");
  await drawer.getByTestId("send-offer-letter").click();
  await expect(page.getByText("Offer letter sent.")).toBeVisible();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  expect(sql(`select source || '|' || recipient_kind || '|' || recipient_email from public.enrollment_offer_letters where application_id = '${id}'`)).toBe(`upload|agent|${agent.email}`);
  // OFFER-SIGN: the agent keeps their own email (once, even with the CC ticked); the student gets their own copy with the signing link.
  expect(sql(`select string_agg(recipient_email || ':' || signing::text, ',' order by signing, recipient_email) from public.notification_deliveries where application_id = '${id}' and event = 'offer_letter_issued'`))
    .toBe(`${agent.email}:false,${name.toLowerCase().replace(/\W+/g, ".")}@example.test:true`);
  expect(sql(`select count(*) from public.enrollment_application_status_history where application_id = '${id}' and new_status = 'offer_issued' and note like 'Offer letter sent to agent%'`)).toBe("1");
  // The agent sees the letter in the portal and accepts it: a confirmation, no signature.
  const agentContext = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` });
  const agentPage = await agentContext.newPage();
  await signInThroughTheForm(agentPage, agent.email);
  await expect(agentPage).toHaveURL(/\/agency/, { timeout: 30_000 });
  await agentPage.goto(`/agency/applications/${id}`);
  await expect(agentPage.getByTestId("offer-banner")).toContainText("Your offer letter is ready");
  await agentPage.getByTestId("accept-offer").click();
  await agentPage.getByRole("alertdialog").getByRole("button", { name: "Accept offer" }).click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_accepted");
  expect(sql(`select accepted_via || '|' || (accepted_at is not null)::text from public.enrollment_offer_letters where application_id = '${id}'`)).toBe("portal|true");
  await agentContext.close();
});

test("status workflow: a template letter goes to the student when staff created the application or the student applied; a declaration mismatch needs a note before the offer", async ({ page }) => {
  const admin = await createAdmin("wf-loo-template");
  const adminAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  const agency = wfAgency("workflow template");
  const tag = person("wf-tpl").local.slice(-6);
  sql(`insert into hr.sign_templates(name, title, body_html, created_by, kind, audience, category)
    values ('E2E LOO ${tag}', 'Letter of offer', '<p>Dear {{student.full_name}}, we are pleased to offer you a place.</p>', '${adminAuth}', 'text', 'student', 'student_offer_letter')`);
  // OFFER-ISSUE-LOCKED: the drawer always uses the default Student Offer Letter template.
  sql(`update hr.sign_templates set is_default = false where category = 'student_offer_letter' and is_default`);
  sql(`update hr.sign_templates set is_default = true where category = 'student_offer_letter' and name = 'E2E LOO ${tag}' and deleted_at is null`);
  // Staff created it for the student (no creator): the letter goes to the student.
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Tem Plate ${tag}', 'tem.plate.${tag}@example.test') returning id`).split("\n")[0];
  const staffMade = wfApplication(agency, "submitted", `Tem Plate ${tag}`, { student_id: student, student_email: `tem.plate.${tag}@example.test`, data: `{"values":{"first_name":"Tem","last_name":"Plate ${tag}"}}` });
  // OFFER-AUTOFILL: the letter asks for the course's initial deposit, so the application has a course with fees.
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('wf-c-${tag}', 'wf-c-${tag}', 'WF${tag}', 'WF${tag} Certificate', 'Published', '0803', '511111', 'Certificate III')`);
  sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee) values ('wf-c-${tag}', null, 10000, 1000, 500)`);
  sql(`begin; select set_config('portal.draft_command', '${staffMade}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${staffMade}', 'wf-c-${tag}', 'WF${tag}', 'WF${tag} Certificate'); commit;`);
  // The student applied directly: also the student.
  const directStudent = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Di Rect ${tag}', 'di.rect.${tag}@example.test') returning id`).split("\n")[0];
  const studentUser = await wfPortalUser("wf-direct", agency, "student", directStudent);
  const direct = wfApplication(agency, "submitted", `Di Rect ${tag}`, { student_id: directStudent, created_by: studentUser.profile, student_email: `di.rect.${tag}@example.test` });
  const client = await signedInClient(admin.email);
  const routed = await client.rpc("portal_offer_letter_recipient", { p_application: direct });
  expect(routed.data?.kind).toBe("student");
  expect(routed.data?.reason).toMatch(/applied directly/);
  // A declaration whose name and signature differ.
  const mismatch = wfApplication(agency, "submitted", `Mis Match ${tag}`, { data: '{"values":{"declaration_name":"Asha Patel","digital_signature":"Someone Else"}}' });

  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/applications/${staffMade}?stage=review`);
  await page.getByTestId("take-action").first().click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: "Issue offer letter" }).click();
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-recipient")).toContainText("Student");
  await expect(drawer.getByTestId("offer-recipient")).toContainText(`tem.plate.${tag}@example.test`);
  await expect(drawer.getByTestId("offer-recipient")).toContainText("Staff created this application for the student");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText(`E2E LOO ${tag} · v1`);
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-pages", "1", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0);
  await expect(drawer.getByTestId("offer-deposit-line")).toContainText("1,500.00");
  // The fixture has no answers, so Review has open items: an admin issues the letter anyway with a note.
  await expect(drawer.getByTestId("offer-review-issues")).toBeVisible();
  await drawer.getByLabel(/Note to issue anyway/).fill("Checked with the student");
  await shot(page, "workflow-offer-template");
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${staffMade}'`)).toBe("offer_issued");
  expect(sql(`select source || '|' || recipient_kind || '|' || recipient_email from public.enrollment_offer_letters where application_id = '${staffMade}'`)).toBe(`template|student|tem.plate.${tag}@example.test`);

  // The mismatch: the offer letter needs a note. ONE-PAGE-APPLICATION (owner 2026-11-26, b92f823a): the student signs once by drawing and the typed
  // signature follows the declarant's name, so the declaration card on Review is the student's own part and shows no mismatch message.
  await page.goto(`/admin/applications/${mismatch}?stage=review`);
  const declarationCard = page.getByTestId("application-card").filter({ has: page.getByRole("heading", { name: "Student Declaration" }) });
  await expect(declarationCard).toContainText("Asha Patel");
  await expect(declarationCard).toContainText("Signed by the student");
  await expect(declarationCard.getByTestId("card-edit")).toHaveCount(0);
  await expect(page.getByTestId("application-cards")).not.toContainText("do not match");
  const [done, total] = (await page.getByText(/^\d+ of \d+ complete$/).first().innerText()).match(/\d+/g)!.map(Number);
  expect(done).toBeLessThan(total);
  await shot(page, "workflow-declaration-mismatch");
  await page.getByTestId("take-action").first().click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: "Issue offer letter" }).click();
  await expect(drawer.getByTestId("offer-mismatch")).toBeVisible();
  await drawer.getByTestId("offer-mode").getByRole("radio", { name: "Upload letter" }).click();
  await drawer.locator("#offer-upload").setInputFiles({ name: "LOO.pdf", mimeType: "application/pdf", buffer: PDF });
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await drawer.getByLabel(/Note to issue anyway/).fill("Confirmed with the student by phone");
  await expect(drawer.getByTestId("send-offer-letter")).toBeEnabled();
});

// DYNAMIC-DOCUMENTS release 4: the new offer letter has a value Skyline does not have: it becomes a question, asked before Send, printed in the PDF; student letters the same.
test("letter questions: a new offer letter's unknown value is asked before Send, a student letter's before it is made", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("letter-questions");
  const adminAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  const agency = wfAgency("letter questions"), tag = person("wf-lq").local.slice(-6);
  const was = sql("select id from hr.sign_templates where category = 'student_offer_letter' and is_default and deleted_at is null");
  sql("update hr.sign_templates set is_default = false where category = 'student_offer_letter' and is_default");
  const template = sql(`insert into hr.sign_templates(name, title, body_html, created_by, kind, audience, category, is_default)
    values ('E2E LQ ${tag}', 'Letter of offer', '<p>Dear {{student.full_name}},</p><p>We are pleased to offer you a place.</p><p>Yours sincerely</p>', '${adminAuth}', 'text', 'student', 'student_offer_letter', true) returning id`).split("\n")[0];
  sql(`insert into hr.sign_template_versions(template_id, version, snapshot, created_by, version_major, version_minor) select id, version, to_jsonb(t), created_by, 1, 0 from hr.sign_templates t where id = '${template}' on conflict do nothing`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Question ${tag}', 'zz.question.${tag}@example.test') returning id`).split("\n")[0];
  const app = wfApplication(agency, "submitted", `Zz Question ${tag}`, { student_id: student, student_email: `zz.question.${tag}@example.test`, data: `{"values":{"first_name":"Zz","last_name":"Question ${tag}"}}` });
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('wf-q-${tag}', 'wf-q-${tag}', 'WQ${tag}', 'WQ${tag} Certificate', 'Published', '0803', '511111', 'Certificate III')`);
  sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee) values ('wf-q-${tag}', null, 10000, 1000, 500)`);
  sql(`begin; select set_config('portal.draft_command', '${app}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${app}', 'wf-q-${tag}', 'WQ${tag}', 'WQ${tag} Certificate'); commit`);
  const letterOf = "category = 'bank_address_letter' and is_default and deleted_at is null";
  const bank = sql(`select id from hr.sign_templates where ${letterOf}`), bankHtml = sql(`select encode(convert_to(body_html, 'utf8'), 'hex') from hr.sign_templates where id = '${bank}'`);
  try {
    await signInThroughTheForm(page, admin.email);
    await expect(page).toHaveURL(/\/admin/);
    await page.route("**/functions/v1/document-signing**", async (route) => {
      const raw = route.request().postData() ?? "";
      if (!raw.startsWith("{") || JSON.parse(raw).action !== "document_read") return route.continue();
      const body = JSON.parse(raw) as { current: { name: string; label: string; type: string }[] };
      return route.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ filled: false, fields: [
        ...body.current.map((c) => ({ label: c.label, type: c.type, matches: c.name, sure: true })), { label: "Parking bay", type: "number" }, { label: "Signed for SLIT", type: "signature" }] }) });
    });
    // the new letter is read: one unknown value, a question to staff
    await page.goto(`/admin/staff/templates?module=students&fields=${template}`);
    await page.getByTestId("form-blank").check();
    const doc = await (await import("pdf-lib")).PDFDocument.create(); const sheet = doc.addPage(); Array.from({ length: 12 }, (_, i) => sheet.drawText(`ZZ made-up offer letter, line ${i + 1}: ____________`, { x: 40, y: 700 - i * 20, size: 11 }));
    await page.getByTestId("form-file").setInputFiles({ name: "zz-offer.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
    await expect(page.getByTestId("form-change")).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId("form-change")).toContainText("Parking bay");
    await page.getByTestId("change-accept").click();
    await expect(page.getByTestId("field-by")).toHaveValue("staff");
    await expect(page.getByTestId("field-show")).toHaveCount(0);
    await page.waitForTimeout(500); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/dynamic-letter-changes.png` });
    await page.getByTestId("form-next").click();
    await expect(page.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/dynamic-letter-preview.png` });
    await page.getByTestId("form-next").click();
    await page.getByTestId("form-publish").click();
    await expect.poll(() => sql(`select version_major || '|' || (body_html like '%Parking bay:</strong> {{x_parking_bay}}</p><p>Yours sincerely%')::text from hr.sign_templates where id = '${template}'`)).toBe("2|true");
    // before Send
    await page.goto(`/admin/applications/${app}?stage=review`);
    await page.getByTestId("take-action").first().click();
    await page.getByTestId("take-action-menu").getByRole("menuitem", { name: "Issue offer letter" }).click();
    const drawer = page.getByTestId("offer-letter-drawer"), bay = drawer.locator("#offer-typed-x_parking_bay");
    await drawer.getByLabel(/Note to issue anyway/).fill("Checked with the student");
    await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
    await bay.fill("near the gate"); await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
    await bay.fill("14"); await expect(drawer.getByTestId("send-offer-letter")).toBeEnabled({ timeout: 30_000 });
    await page.waitForTimeout(500); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/dynamic-letter-question.png` });
    await drawer.getByTestId("send-offer-letter").click();
    await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${app}'`)).toBe("offer_issued");
    expect(sql(`select variable_values->>'x_parking_bay' from public.enrollment_offer_letters where application_id = '${app}'`)).toBe("14");
    // the PDF that is sent with the answer, never the one made before it
    const sent = await (await import("pdfjs-dist/legacy/build/pdf.mjs")).getDocument({ data: new Uint8Array(Buffer.from(sql(`select replace(encode(content, 'base64'), chr(10), '') from public.enrollment_offer_letters where application_id = '${app}'`), "base64")) }).promise;
    expect((await (await sent.getPage(1)).getTextContent()).items.map((i) => (i as { str?: string }).str ?? "").join("")).toMatch(/Parking bay:\s*14/);
    // a student letter: the question holds the approval, on a phone too
    sql(`update hr.sign_templates set body_html = body_html || '<p>Addressed to: {{x_addressed_to}}</p>' where id = '${bank}'`);
    const request = sql(`insert into public.student_letter_requests(student_id, type, status) values ('${student}', 'bank_address', 'requested') returning id`).split("\n")[0];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/admin/letter-requests?open=${request}`);
    const letter = page.getByTestId("letter-staff-drawer");
    await letter.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(letter.getByRole("button", { name: "Approve and make the letter" })).toBeDisabled();
    await letter.locator("#letter-x_addressed_to").fill("Zz Bank");
    await page.waitForTimeout(500); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/dynamic-student-letter-phone.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await letter.getByRole("button", { name: "Approve and make the letter" }).click();
    await expect.poll(() => sql(`select status || '|' || (answers->>'x_addressed_to') from public.student_letter_requests where id = '${request}'`)).toMatch(/^(approved|ready)\|Zz Bank$/);
  } finally {
    sql(`update hr.sign_templates set body_html = convert_from(decode('${bankHtml}', 'hex'), 'utf8') where id = '${bank}'`);
    sql(`update hr.sign_templates set is_default = false, status = 'archived' where id = '${template}'`);
    if (was) sql(`update hr.sign_templates set is_default = true where id = '${was}'`);
  }
});

/* ------------------------------------------------------------------ offer letter (LOO) templates and the issue drawer */
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ASSET_SRC = /\/storage\/v1\/object\/public\/template-assets\/default\/[0-9a-f-]{36}\.png$/;
/** The text of each page of a PDF (pdf.js in Node; the browser in the lab cannot draw pdf.js pages). */
async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push(((await (await doc.getPage(n)).getTextContent()).items as Array<{ str: string }>).map((t) => t.str).join(" "));
  return pages;
}

/** The real SLIT letter as an active template (the seeds need an admin, so they run again here; both are idempotent). */
/** An older lab run's seed (or 20261113330000 re-run) may have left the issue RPC without p_payment, which 20261116170000 dropped:
 *  drop it again (as on hosted), else every call through the API is ambiguous. */
function noOldIssueRpc() {
  sql(`drop function if exists public.portal_offer_letter_issue_template(uuid, uuid, integer, text, text, jsonb, text, text, text); notify pgrst, 'reload schema';`);
}
/** Functions of the schemas the letter migrations write to, and the variable registry, as they are now (restored after a re-run). */
const SEED_SCHEMAS = "'public', 'hr', 'skyline_private'";
function seedSlitLetter(): string {
  // The SLIT letter's template rows come from 20261113300000 / 20261113320000, and 20261207290000 takes the "elect to pay more" wording
  // out of them (OFFER-AUTOFILL). Re-running them would also put back their November
  // functions (signing_service, the letter values, the CC copy...) and registry labels, which later migrations replaced: the lab would then
  // run code hosted no longer has. So in one session: note every function and registry row, re-run them for the rows, then put back each
  // function they changed, drop each one they added and restore the registry (one transaction: all or nothing).
  sql(`begin;
    create temp table seed_fn on commit drop as select p.oid::regprocedure::text as sig, case when p.prokind = 'f' then pg_get_functiondef(p.oid) end as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in (${SEED_SCHEMAS}) and p.prokind = 'f';
    create temp table seed_lv on commit drop as select * from public.letter_variables;
    ${readFileSync("supabase/migrations/20261113300000_standard_letter_of_offer.sql", "utf8")}
    ${readFileSync("supabase/migrations/20261113320000_slit_letter_of_offer.sql", "utf8")}
    ${readFileSync("supabase/migrations/20261207290000_offer_letter_autofill.sql", "utf8")}
    do $seed$ declare x record; begin
      for x in select b.def from seed_fn b where not exists (select 1 from pg_proc p where p.oid::regprocedure::text = b.sig and p.prokind = 'f' and (case when p.prokind = 'f' then pg_get_functiondef(p.oid) end) = b.def) loop
        execute x.def;
      end loop;
      for x in select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname in (${SEED_SCHEMAS}) and p.prokind = 'f' and p.oid::regprocedure::text not in (select sig from seed_fn) loop
        execute 'drop function ' || x.sig;
      end loop;
    end $seed$;
    delete from public.letter_variables where true;
    insert into public.letter_variables select * from seed_lv;
    notify pgrst, 'reload schema';
    commit;`);
  noOldIssueRpc();
  sql(`update hr.sign_templates set is_default = false where category = 'student_offer_letter' and is_default`);
  const id = sql(`select id from hr.sign_templates where category = 'student_offer_letter' and name = 'SLIT Letter of Offer and Written Agreement' and deleted_at is null`);
  sql(`update hr.sign_templates set is_default = true where id = '${id}'`); // OFFER-ISSUE-LOCKED: the letter the drawer uses
  expect(sql(`select status || '|' || cardinality(public.letter_template_unmapped(concat_ws(' ', title, header_html, body_html, footer_html))) from hr.sign_templates where id = '${id}'`)).toBe("active|0");
  return id;
}
/** OFFER-AUTOFILL: what the student's answers need for the SLIT letter (nothing is typed in on the letter). */
const SLIT_STUDENT = { mobile: "+61400000000", gender: "Female", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
/** OFFER-AUTOFILL: the course setup the letter prints (CRICOS, duration, mode, an intake chosen on the application, the fees with a deposit). */
/** COURSE-NEEDS-STAFF (2026-12): a course takes new students only with a confirmed active trainer and an active default room; the fixture gives it both. */
function staffCourse(course: string) {
  sql(`insert into hr.staff_profiles(first_name, last_name, email, status) select 'ZZ', 'E2E course trainer', 'zz.e2e.course.trainer@example.test', 'active'
         where not exists (select 1 from hr.staff_profiles where email = 'zz.e2e.course.trainer@example.test');
       insert into public.course_trainers(course_id, staff_id, status, source) select '${course}', p.id, 'confirmed', 'manual' from hr.staff_profiles p where p.email = 'zz.e2e.course.trainer@example.test' on conflict (course_id, staff_id) do nothing;
       insert into public.course_default_rooms(course_id, room_id) select '${course}', k.id from public.classrooms k where k.is_active order by k.name limit 1 on conflict do nothing;`);
}
function completeCourseSetup(id: string, course: string, start = "2027-06-07") {
  sql(`update public.cms_courses set cricos = '0101234', duration = '52 Weeks', mode = 'Face-to-Face' where id = '${course}'`);
  const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${course}', '${start}', '2028-06-02', '${start.slice(0, 7)}') returning id`).split("\n")[0];
  sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee, deposit, hours_per_week, campus) values ('${course}', null, 14000, 250, 500, 3000, '20', 'Level 8, 310 King Street, Melbourne VIC 3000')`);
  sql(`begin; select set_config('portal.draft_command', '${id}', true); update public.enrollment_application_courses set intake_id = '${intake}' where application_id = '${id}'; commit;`);
}
/** A valid orientation date: a week from today (before every fixture's start date). */
const orientationDay = (days = 7) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

test("offer letter: the real SLIT letter on an application like SLIT-2026-0080 (course by slug, no fees or intake, an agency without agent): choose template, letterhead from the Website settings, CC to the agency, sent", async ({ page }) => {
  const admin = await createAdmin("loo-standard");
  const standard = seedSlitLetter();
  const agency = wfAgency("loo standard");
  sql(`update public.agencies set business_email = 'office.${agency.slice(0, 8)}@example.test' where id = '${agency}'`);
  const tag = person("loo-std").local.slice(-6);
  const course = `c-${tag}`, slug = `msf${tag}-certificate-iii-in-glass-and-glazing`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', '${slug}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing', 'Published', '0803', '511111', 'Certificate III')`);
  staffCourse(course);
  const values = { title: "Miss", first_name: "Hima", middle_name: "G", last_name: "Patel", dob: "1995-03-13", nationality: "India", passport_number: "P0000000",
    au_street: "10 Example Gra", au_suburb: "Tarneit", au_state: "VIC", au_zip: "3029", preferred_intake: "December 2026" };
  const id = wfApplication(agency, "submitted", `Hima ${tag}`, { student_email: `hima.${tag}@example.test`, intake: "December 2026", data: JSON.stringify({ values }) });
  // As on hosted: the application's course row holds the course page's slug, not the course id, and no intake; the name repeats the code.
  // APP-COURSE-CHECK: a course stored by slug before the check (old rows are kept as they are).
  sql(`begin; alter table public.enrollment_application_courses disable trigger portal_course_exists; select set_config('portal.draft_command', '${id}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${id}', '${slug}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing'); alter table public.enrollment_application_courses enable trigger portal_course_exists; commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  // OFFER-ISSUE-LOCKED: the default Student Offer Letter, preselected and not changeable.
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement");
  await expect(drawer.getByLabel("Template")).toHaveCount(0);
  void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-pages", /^[1-9][0-9]?$/, { timeout: 30_000 });
  // OFFER-LETTER-OVERRIDES (replaces OFFER-AUTOFILL's "nothing typed"): the start date, CRICOS and fees the course setup does not have (the
  // course is found by its slug) are listed under Missing details for this offer letter, to type for this letter; Send stays disabled.
  const keys = await drawer.getByTestId("offer-typed-item").evaluateAll((items) => items.map((el) => el.getAttribute("data-key") ?? ""));
  for (const key of ["course.start_date", "course.cricos", "fees.tuition"]) expect(keys, key).toContain(key);
  expect(keys, "the course comes from the course setup").not.toContain("course.code_and_name");
  for (const key of keys) expect(key, "the letterhead is filled from the Website settings").not.toMatch(/^institute\.(address|email|phone|rto|cricos|website|legal_name|abn)$/);
  await expect(drawer.getByTestId("offer-typed-course")).toHaveAttribute("target", "_blank");
  await expect(drawer.getByTestId("offer-typed-note")).toContainText("These values are used for this offer letter only.");
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  // CC: no agent on this application, so the agency's main email gets the copy (ticked), with a warning.
  await expect(drawer.getByTestId("cc-agent")).toContainText(`office.${agency.slice(0, 8)}@example.test`);
  await expect(drawer.getByTestId("cc-agent-warning")).toContainText("agency's main email");
  await expect(drawer.getByTestId("cc-agent-toggle")).toBeChecked();
  await shot(page, "loo-standard-missing");
  // The course is set up (as staff would in Course setup) and the student's answers completed; Refresh fills the letter again.
  completeCourseSetup(id, course);
  sql(`update public.enrollment_applications set data = jsonb_set(data, '{values}', (data->'values') || '${JSON.stringify(SLIT_STUDENT)}'::jsonb) where id = '${id}'`);
  await drawer.getByTestId("offer-typed-refresh").click();
  await expect(drawer.getByTestId("offer-typed")).toHaveCount(0, { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0);
  await expect(drawer.getByTestId("offer-deposit-line")).toContainText("$750.00 (initial fees)");
  // The orientation date is the only input: not in the past, strictly before the start date (07/06/2027).
  const orientation = drawer.getByTestId("offer-orientation");
  await orientation.fill(orientationDay(-2));
  await expect(drawer.getByTestId("offer-orientation-error")).toContainText("cannot be in the past");
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await orientation.fill("2027-06-07");
  await expect(drawer.getByTestId("offer-orientation-error")).toContainText("must be before the course start date (07/06/2027)");
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await orientation.fill(orientationDay());
  await expect(drawer.getByTestId("offer-orientation-error")).toHaveCount(0);
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  // The review still has open items for this fixture: the override note (unchanged).
  await drawer.getByLabel(/Note to issue anyway/).fill("Checked with the student");
  await expect(drawer.getByTestId("send-offer-letter")).toHaveText(/Send offer letter/);
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  expect(sql(`select template_name || '|' || (select string_agg(m->>'key', ',') from jsonb_array_elements(manual_values) m) || '|' || payment_amount_cents from public.enrollment_offer_letters where application_id = '${id}'`))
    .toBe("SLIT Letter of Offer and Written Agreement|course.orientation|75000");
  const pages = await pdfPages(Uint8Array.from(Buffer.from(sql(`select encode(content, 'base64') from public.enrollment_offer_letters where application_id = '${id}'`).replace(/\s+/g, ""), "base64")));
  expect(pages.length, "the full SLIT letter").toBeGreaterThanOrEqual(8);
  pages.forEach((text, i) => {
    expect(text, `page ${i + 1} footer`).toContain(`Page ${i + 1} of ${pages.length}`);
    expect(text, `page ${i + 1} letterhead`).toContain("Head Office:");
  });
  const all = pages.join(" ");
  expect(all).toContain("Hima G Patel");
  expect(all, "the code is printed once").not.toContain(`MSF${tag} MSF${tag}`);
  expect(all).toContain(`MSF${tag} Certificate III in Glass and Glazing`);
  expect(all, "no placeholder left").not.toMatch(/\[(Address|Admissions email|Email|Phone|Website|ABN|Legal name)\]/);
  // The agency's copy is queued with the letter and named in the status history.
  expect(sql(`select count(*) from public.notification_deliveries where application_id = '${id}' and event = 'offer_letter_issued' and recipient_email = 'office.${agency.slice(0, 8)}@example.test'`)).toBe("1");
  expect(sql(`select count(*) from public.enrollment_application_status_history where application_id = '${id}' and new_status = 'offer_issued' and note like '%CC: office.%'`)).toBe("1");
});

test("offer letter: a packaged application (2 courses): a course row and a fee block per course, the combined total, the deposit once", async ({ page }) => {
  const admin = await createAdmin("loo-packaged");
  const standard = seedSlitLetter();
  const agency = wfAgency("loo packaged");
  const tag = person("loo-pkg").local.slice(-6);
  const courses = [{ id: `pa-${tag}`, code: `PKA${tag}`, name: `PKA${tag} Certificate III in Packaging`, start: "2027-02-01", end: "2027-12-17", tuition: 14000 },
    { id: `pb-${tag}`, code: `PKB${tag}`, name: "Diploma of Packaging", start: "2028-02-07", end: "2029-02-02", tuition: 16000 }];
  const intakes = courses.map((c) => {
    sql(`insert into public.cms_courses(id, slug, code, name, cricos, duration, mode, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${c.id}', '${c.id}', '${c.code}', '${c.name}', '0${tag}X', '52 Weeks', 'Face-to-Face', 'Published', '0803', '511111', 'Certificate III')`);
    staffCourse(c.id);
    const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${c.id}', '${c.start}', '${c.end}', '${c.start.slice(0, 7)}') returning id`).split("\n")[0];
    sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee, deposit, orientation, hours_per_week, campus) values ('${c.id}', null, ${c.tuition}, 250, 500, 3000, 'The Monday before the start, 9:30 am', '20', 'Level 8, 310 King Street, Melbourne VIC 3000')`);
    return intake;
  });
  const values = { title: "Mr", first_name: "Pack", last_name: "Age", dob: "2000-01-31", nationality: "India", passport_number: "P1111111", mobile: "+61400000000", gender: "Male",
    au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
  const id = wfApplication(agency, "submitted", `Pack ${tag}`, { student_email: `pack.${tag}@example.test`, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true);
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, created_at) values
      ('${id}', '${courses[0].id}', '${courses[0].code}', '${courses[0].name}', '${intakes[0]}', now() - interval '1 minute'),
      ('${id}', '${courses[1].id}', '${courses[1].code}', '${courses[1].name}', '${intakes[1]}', now()); commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement"); void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-pages", /^[0-9]+$/, { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-letter-preview")).not.toHaveAttribute("data-pages", "0", { timeout: 30_000 });
  // Both courses have their setup: nothing is missing, of either course; only the orientation date is entered.
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0);
  await expect(drawer.locator('[data-testid^="letter-input-"]'), "no value is typed in").toHaveCount(0);
  // Variable check: the second course's values are listed as course 2.
  await drawer.getByTestId("toggle-variable-check").click();
  await expect(drawer.locator('[data-testid=variable-check-row][data-key="course.code_and_name#1"]')).toContainText(`${courses[1].code} Diploma of Packaging`);
  await drawer.getByTestId("offer-orientation").fill(orientationDay());
  await drawer.getByLabel(/Note to issue anyway/).fill("Packaged offer checked");
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  const all = (await pdfPages(Uint8Array.from(Buffer.from(sql(`select encode(content, 'base64') from public.enrollment_offer_letters where application_id = '${id}'`).replace(/\s+/g, ""), "base64")))).join(" ");
  for (const c of courses) expect(all, `${c.code} in the course table and its fee block`).toMatch(new RegExp(`${c.code}[^]*${c.code}`));
  expect(all).toContain("AUD$14,750.00"); // first course total (tuition + application + material)
  expect(all).toContain("AUD$16,500.00"); // second course total (MC-7: the application fee is paid with the first course only)
  expect(all).toContain("Combined total");
  expect(all.replace(/\s+/g, ""), "the combined total (bold, so the text comes out in pieces)").toContain("AUD$31,250.00");
  expect(all.split("Initial Deposit").length - 1, "the deposit is shown once").toBe(1);
  expect(sql(`select payment_amount_cents from public.enrollment_offer_letters where application_id = '${id}'`), "MC-7: the first course's initial fees only ($750; the later course's material fee is Scheduled after signing)").toBe("75000");
  expect(all, "first start and last end across the courses").toContain("01/02/2027");
  expect(all).toContain("02/02/2029");
});

test("offer letter: no active student template: the drawer offers Create template and Upload letter instead", async ({ page }) => {
  const admin = await createAdmin("loo-none");
  const agency = wfAgency("loo none");
  const id = wfApplication(agency, "submitted", `NoTpl ${person("loo-none").local.slice(-6)}`);
  const active = sql(`select coalesce(string_agg(id::text, ','), '') from hr.sign_templates where category = 'student_offer_letter' and status = 'active' and deleted_at is null`);
  if (active) sql(`set session_replication_role = replica; update hr.sign_templates set status = 'archived' where id in ('${active.split(",").join("','")}');`);
  try {
    await signInThroughTheForm(page, admin.email);
    await expect(page).toHaveURL(/\/admin/);
    await openIssueOffer(page, id);
    const drawer = page.getByTestId("offer-letter-drawer");
    await expect(drawer.getByTestId("offer-no-template")).toContainText("No offer letter template yet");
    await expect(drawer.getByTestId("offer-no-template")).toContainText("Sign › Templates");
    await expect(drawer.getByTestId("offer-preview-placeholder")).toBeVisible();
    // Create template opens Sign › Templates with the student letter editor in the record drawer over the application (the screen stays).
    await drawer.getByTestId("offer-create-template").click();
    await expect(page).toHaveURL(/[?&]drawer=%2Fadmin%2Fsigning%2Ftemplates%3Fnew%3Dstudent_offer_letter|[?&]drawer=\/admin\/signing\/templates%3Fnew%3Dstudent_offer_letter/);
    await expect(page.getByTestId("letter-preview-sample")).toBeVisible();
    // Upload letter instead, from the issue drawer opened again.
    await openIssueOffer(page, id);
    await page.getByTestId("offer-letter-drawer").getByTestId("offer-upload-instead").click();
    await expect(page.getByTestId("offer-letter-drawer").locator("#offer-upload")).toBeAttached();
  } finally {
    if (active) sql(`set session_replication_role = replica; update hr.sign_templates set status = 'active' where id in ('${active.split(",").join("','")}');`);
  }
});

test("offer letter templates: a logo inserted and pictures pasted go to template-assets, a pasted Word table keeps its borders and alignment, variables are chips, unmapped tokens keep it inactive", async ({ page }) => {
  const admin = await createAdmin("loo-tpl");
  const tag = person("loo-tag").local.slice(-6);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // Sign › Templates: New template asks who it is for; Students / Applications opens the Letter of Offer (student) editor.
  await page.goto("/admin/signing/templates");
  await page.getByTestId("new-template").click();
  await page.getByTestId("template-audience-student").click();
  await expect(page.getByTestId("letter-preview-sample")).toBeVisible();
  const dialog = page.getByTestId("template-dialog");
  await dialog.getByTestId("template-name").fill(`E2E LOO tpl ${tag}`);
  await dialog.getByRole("option", { name: `+ Add new: E2E LOO tpl ${tag}` }).click();
  await expect(dialog.getByLabel("Document title")).toHaveCount(0);
  await expect(dialog.getByLabel("Document type")).toHaveCount(0);
  // LETTERHEAD-ON-DOCUMENTS: ticked by default; this test writes its own header and footer.
  await dialog.getByTestId("template-use-letterhead").uncheck();
  // Header: the logo through Insert image is uploaded to template-assets (not embedded).
  await dialog.getByTestId("section-tab-header").click();
  const header = dialog.getByTestId("section-editor-header");
  await header.click();
  await page.getByTestId("section-header").getByRole("button", { name: "Insert image" }).click();
  await page.getByTestId("section-editor-header-image-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(PNG_B64, "base64") });
  await expect(header.locator("img")).toHaveAttribute("src", ASSET_SRC, { timeout: 30_000 });
  // Body: pasted from Word: an embedded picture is re-hosted, one from another site is reported, the table keeps its borders and alignment,
  // {{variables}} become chips; an old $[placeholder] stays marked.
  await dialog.getByTestId("section-tab-body").click();
  const body = dialog.getByTestId("section-editor-body");
  await body.click();
  const pasted = `<p>Dear {{student.full_name}},</p><p><img src="data:image/png;base64,${PNG_B64}" width="80" height="40"></p><p><img src="https://evil.example/logo.png"></p>`
    + `<table class=MsoTableGrid border=1 style='border-collapse:collapse;border:none'><tr><td style='border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt'><p class=MsoNormal>Tuition</p></td>`
    + `<td style='border:solid windowtext 1.0pt;border-left:none;padding:0cm 5.4pt 0cm 5.4pt'><p class=MsoNormal align=right style='text-align:right'>{{fees.tuition}}</p></td></tr></table><p>Ref $[dogField]</p>`;
  await body.evaluate((el, html) => {
    const data = new DataTransfer(); data.setData("text/html", html);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, pasted);
  await expect(body.locator("img")).toHaveCount(1, { timeout: 30_000 });
  await expect(body.locator("img")).toHaveAttribute("src", ASSET_SRC);
  await expect(page.getByTestId("section-editor-body-notice")).toContainText("1 picture could not be copied");
  await expect(body.locator('.var-chip[data-var="student.full_name"]')).toHaveText("Student · Full name");
  await expect(body.locator('.var-chip[data-var="fees.tuition"]')).toBeVisible();
  // Insert variable: a chip at the cursor, saved as {{course.name}}.
  await body.locator("p", { hasText: "Ref" }).click();
  await page.keyboard.press("End");
  await page.getByTestId("section-body").getByTestId("letter-var-course.name").click();
  await expect(body.locator('.var-chip[data-var="course.name"]')).toBeVisible();
  await shot(page, "loo-template-editor");
  // Save: the unmapped token is listed; the template is saved inactive.
  await page.getByTestId("template-save").click();
  const check = page.getByTestId("letter-variable-check");
  await expect(check.getByTestId("unmapped-token")).toHaveCount(1);
  await expect(check.getByTestId("unmapped-token")).toHaveAttribute("data-token", "$[dogField]");
  await page.getByRole("button", { name: "Save as inactive" }).click();
  await choose(page.getByTestId("template-for-filter"), "student");
  const row = page.getByTestId("sign-template-row").filter({ hasText: `E2E LOO tpl ${tag}` });
  await expect(row).toContainText("inactive");
  await expect(row).toContainText("Letter of Offer (student)");
  await row.getByTestId("letter-template-toggle").click();
  await expect(page.getByRole("alert")).toContainText("Map every variable");
  const saved = sql(`select status || '|' || version || '|' || header_html || '|' || body_html from hr.sign_templates where name = 'E2E LOO tpl ${tag}'`);
  expect(saved.startsWith("archived|1|")).toBe(true);
  for (const kept of ["template-assets/default/", "{{student.full_name}}", "{{fees.tuition}}", "{{course.name}}", "border-top:1pt solid #000000", "border-left:none", "padding:0pt 5.4pt", "text-align:right"])
    expect(saved, kept).toContain(kept);
  for (const gone of ["data:image", "evil.example", "MsoTableGrid", "var-chip"]) expect(saved, gone).not.toContain(gone);
  const client = await signedInClient(admin.email);
  const id = sql(`select id from hr.sign_templates where name = 'E2E LOO tpl ${tag}'`);
  expect((await client.rpc("letter_template_set_active", { p_id: id, p_active: true })).error?.message).toMatch(/Map every variable/);
  // Map to variable converts it everywhere; saved again (version 2) it can be made active.
  await row.getByRole("button", { name: "Edit" }).click();
  await choose(page.getByTestId("unmapped-tokens").getByTestId("unmapped-map-select"), "application.reference");
  await page.getByTestId("unmapped-tokens").getByTestId("unmapped-convert").click();
  await expect(page.getByTestId("unmapped-tokens")).toHaveCount(0);
  await page.getByTestId("template-save").click();
  await expect(page.getByTestId("unmapped-none")).toBeVisible();
  await page.getByTestId("template-save-confirm").click();
  await row.getByTestId("letter-template-toggle").click();
  await expect(row).toContainText("· active");
  expect(sql(`select status || '|' || version || '|' || (body_html like '%Ref {{application.reference}}%')::text from hr.sign_templates where id = '${id}'`)).toBe("active|2|true");
  // Preview with the sample application: the letter is made in the browser, with the uploaded logo.
  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("letter-preview-sample").click();
  await expect(page.getByTestId("letter-preview")).toHaveAttribute("data-pages", "1", { timeout: 30_000 });
  await expect(page.getByTestId("letter-preview")).toHaveAttribute("data-missing", "");
});

test("offer letter: values from the application, course, intake and fees, read-only; a missing student detail is fixed where it comes from; missing course details are typed for this letter only (OFFER-LETTER-OVERRIDES); header and footer on every page", async ({ page }) => {
  const admin = await createAdmin("loo-issue");
  noOldIssueRpc();
  const adminAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  const agency = wfAgency("loo issue");
  const tag = person("loo-iss").local.slice(-6);
  const course = `loo-course-${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', '${course}', 'BSB${tag}', 'Diploma of Business ${tag}', 'Published', '0803', '511111', 'Certificate III')`);
  staffCourse(course);
  const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${course}', '2027-02-03', '2028-02-02', 'February 2027') returning id`).split("\n")[0];
  sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee) values ('${course}', null, 14000, 250), ('${course}', '${intake}', 14500, null)`);
  const values = { title: "ms", first_name: "ASHA", middle_name: "rani", last_name: "o'neil", dob: "2001-04-12", nationality: "India", au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000" };
  const id = wfApplication(agency, "submitted", `Asha ${tag}`, { student_email: `asha.${tag}@example.test`, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('${id}', '${course}', 'BSB${tag}', 'Diploma of Business ${tag}', '${intake}'); commit;`);
  const clauses = Array.from({ length: 45 }, (_, i) => `<p>Clause ${i + 1}: the student agrees to the terms of enrolment, refunds, attendance and course progress.</p>`).join("");
  sql(`insert into hr.sign_templates(name, title, header_html, body_html, footer_html, created_by, kind, audience, category) values ('E2E LOO issue ${tag}', 'Letter of offer',
    '<table style="border:none;width:100%"><tr><td style="width:50%"><strong>Skyline Institute of Technology</strong></td><td style="text-align:right;width:50%">Level 8, 310 King Street, Melbourne VIC 3000</td></tr></table>',
    '<p>Dear {{student.full_name}}, born {{student.dob}}, passport {{student.passport_number}}.</p><p>{{course.name}} (CRICOS {{course.cricos}}) starts {{course.start_date}} ({{course.intake}}). Tuition {{fees.tuition}}, total {{fees.total}}, material {{fees.material}}.</p>${clauses}',
    '<p>Page {{page.number}} of {{page.total}} · {{student.initial_line}}</p>', '${adminAuth}', 'text', 'student', 'student_offer_letter')`);
  // OFFER-ISSUE-LOCKED: the drawer always uses the default Student Offer Letter template.
  sql(`update hr.sign_templates set is_default = false where category = 'student_offer_letter' and is_default`);
  sql(`update hr.sign_templates set is_default = true where category = 'student_offer_letter' and name = 'E2E LOO issue ${tag}' and deleted_at is null`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText(`E2E LOO issue ${tag} · v1`);
  const preview = drawer.getByTestId("offer-letter-preview");
  await expect(preview).toHaveAttribute("data-pages", /^[2-9]$/, { timeout: 30_000 });
  // Missing in the system: the passport (the application, fixed there). OFFER-LETTER-OVERRIDES: CRICOS and the material fee (the course)
  // are typed for this letter. Send counts all three. The initial fees are the course's (enrolment fee alone: no material fee in the course).
  await expect(drawer.getByTestId("offer-missing-count")).toHaveText("1");
  await expect(drawer.locator('[data-testid=offer-missing-item][data-key="student.passport_number"]').getByTestId("offer-missing-fix")).toHaveText("Open application");
  await expect(drawer.getByTestId("offer-typed-count")).toHaveText("2");
  await expect(drawer.locator('[data-testid=offer-typed-item][data-key="course.cricos"]')).toContainText("CRICOS course code");
  await expect(drawer.locator('[data-testid=offer-typed-item][data-key="fees.material"]')).toContainText("Material fee");
  await expect(drawer.getByTestId("offer-typed-course")).toHaveAttribute("href", `/admin/lms/courses?course=${course}`);
  await expect(drawer.getByTestId("offer-deposit-line")).toContainText("$250.00");
  await expect(drawer.getByTestId("send-offer-letter")).toHaveText("Send (3 details missing)");
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await expect(drawer.locator('[data-testid^="letter-input-"], [data-testid^="leave-blank-"], [data-testid^="save-source-"], [data-testid=offer-conditions]'), "no other inputs").toHaveCount(0);
  // The values resolved from the application, the course, the intake and the fee setup.
  await drawer.getByTestId("toggle-variable-check").click();
  const valueOf = (key: string) => drawer.locator(`[data-testid=variable-check-row][data-key="${key}"]`).getByTestId("variable-check-value");
  await expect(valueOf("student.full_name")).toHaveText("Ms Asha Rani O'Neil");
  await expect(valueOf("student.dob")).toHaveText("12/04/2001");
  await expect(valueOf("course.start_date")).toHaveText("03/02/2027");
  await expect(valueOf("fees.tuition")).toHaveText("AUD$14,500.00");
  await expect(valueOf("fees.total")).toHaveText("AUD$14,750.00");
  // The preview marks what is missing (the marks are drawn over pdf.js pages, which the lab's Chromium does not draw: read the list).
  await expect(preview).toHaveAttribute("data-missing", /course\.cricos/);
  await shot(page, "loo-issue-missing");
  // The database refuses a student value typed on the letter (an old page or a hand-made call): it is fixed on the application.
  const client = await signedInClient(admin.email);
  const refused = await client.rpc("portal_offer_letter_issue_template", { p_application: id, p_template: sql(`select id from hr.sign_templates where name = 'E2E LOO issue ${tag}'`), p_template_version: 1,
    p_file_name: "x.pdf", p_content_base64: "JVBERi0xLjQK", p_manual: [{ key: "student.passport_number", value: "P1", mode: "letter" }] });
  expect(refused.error?.message ?? "").toMatch(/cannot be typed in on the offer letter/);
  sql(`update public.enrollment_applications set data = jsonb_set(data, '{values,passport_number}', '"P7654321"') where id = '${id}'`);
  await drawer.getByTestId("offer-missing-refresh").click();
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0, { timeout: 30_000 });
  // The course details typed for this letter: checked as the course field is (a CRICOS code is six digits and a letter).
  const typedInput = (key: string) => drawer.locator(`[data-testid=offer-typed-input][data-key="${key}"]`);
  await typedInput("course.cricos").fill("0101234");
  await expect(drawer.locator('[data-testid=offer-typed-item][data-key="course.cricos"]').getByTestId("offer-typed-error")).toContainText("six digits and a letter");
  await expect(drawer.getByTestId("send-offer-letter")).toBeDisabled();
  await typedInput("course.cricos").fill("112739c");
  await typedInput("fees.material").fill("500");
  await expect(drawer.getByTestId("offer-typed-error")).toHaveCount(0);
  await shot(page, "loo-issue-typed");
  await expect(drawer.getByTestId("send-offer-letter")).toHaveText(/Send offer letter/);
  await expect(preview).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  // Review still has open items for this short fixture: the admin override note.
  await drawer.getByLabel(/Note to issue anyway/).fill("Checked with the student");
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  expect(sql(`select template_name || '|' || template_version || '|' || (select string_agg(m->>'key' || '=' || (m->>'value'), ',' order by m->>'key') from jsonb_array_elements(manual_values) m) || '|' || (variable_values->>'course.cricos') || '|' || payment_amount_cents from public.enrollment_offer_letters where application_id = '${id}'`))
    .toBe(`E2E LOO issue ${tag}|1|course.cricos=112739C,fees.material=AUD$500.00|112739C|25000`);
  expect(sql(`select coalesce(cricos, '') || '|' || (select count(*) from public.course_fee_setups s where s.course_id = c.id and s.material_fee is not null)::text from public.cms_courses c where id = '${course}'`), "the course is not changed").toBe("|0");
  const note = sql(`select note from public.enrollment_application_status_history where application_id = '${id}' and new_status = 'offer_issued'`);
  expect(note).toContain("Offer letter sent with manually entered: CRICOS course code, Material fee");
  expect(note).not.toContain("112739C");
  expect(note).toContain("Initial fees (enrolment and material) AUD 250.00, sent in a separate email with the pay link after signing (nothing is paid at signing)");
  expect(note).not.toContain("Filled by hand");
  // The PDF that was sent: the header and the footer with its page number on every page; the values in the text.
  const pages = await pdfPages(Uint8Array.from(Buffer.from(sql(`select encode(content, 'base64') from public.enrollment_offer_letters where application_id = '${id}'`).replace(/\s+/g, ""), "base64")));
  expect(pages.length).toBeGreaterThanOrEqual(2);
  pages.forEach((text, i) => {
    expect(text, `page ${i + 1} header`).toContain("Skyline Institute");
    expect(text, `page ${i + 1} footer`).toContain(`Page ${i + 1} of ${pages.length}`);
    expect(text, `page ${i + 1} initials`).toContain("Student initials:");
  });
  const all = pages.join(" ");
  for (const expected of ["Dear Ms Asha Rani O'Neil, born 12/04/2001, passport P7654321.", "(CRICOS 112739C) starts 03/02/2027 (February 2027)", "Tuition AUD$14,500.00", "material AUD$500.00."]) expect(all).toContain(expected);
});

// ------------------------------------------------------------------ OFFER-SIGN: the student signs the offer letter from the email, without logging in
// email-sender makes the student's personal link when it sends the email; the public /sign page shows only that letter; a 6-digit code
// emailed to the student confirms them; signing stores the signed letter and the certificate on the application and moves it to Offer accepted.
const runNotificationWorker = async () => {
  const response = await fetch(`${E2E_API_URL}/functions/v1/email-sender`, { method: "POST", headers: { Authorization: `Bearer ${E2E_SERVICE_KEY}`, "Content-Type": "application/json" }, body: "{}" });
  expect(response.status, await response.clone().text()).toBe(200);
};
const deliveryState = (id: string, email: string) => sql(`select coalesce(string_agg(state, ',' order by created_at), '') from public.notification_deliveries where application_id = '${id}' and event = 'offer_letter_issued' and recipient_email = '${email}'`);
/** Runs the worker until `count` of the student's offer emails are sent (the first runs may wait for the signing places). */
async function sendOfferEmails(id: string, email: string, count = 1, timeout = 60_000) {
  await expect.poll(async () => { await runNotificationWorker(); return deliveryState(id, email).split(",").filter((s) => s === "sent").length; }, { timeout, intervals: [1000, 2000, 5000] }).toBe(count);
}
const signing = async (body: Record<string, unknown>) => {
  const response = await fetch(`${E2E_API_URL}/functions/v1/document-signing`, { method: "POST", headers: { Authorization: `Bearer ${E2E_ANON_KEY}`, apikey: E2E_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const offerMails = async (email: string) => (await hrMails(email)).filter((m) => /^Offer letter for application/.test(m.subject));
const letterBytes = (id: string, column = "content") => Uint8Array.from(Buffer.from(sql(`select encode(${column}, 'base64') from public.enrollment_offer_letters where application_id = '${id}' order by issued_at desc limit 1`).replace(/\s+/g, ""), "base64"));
const activateNotifications = () => sql(`insert into public.notification_activation(tenant_id, note) select null, 'e2e offer signing' where not exists (select 1 from public.notification_activation where tenant_id is null and revoked_at is null)`);

test("offer signing: the SLIT letter is emailed to the student with a personal link; viewed and signed without logging in (code, initials; no YES / NO since OFFER-AUTOFILL); Offer accepted with no payment on the page; the course's initial fees invoiced on the application and emailed once with the pay link (INITIAL-FEES); signed copy and certificate in Documents; the link then says Already signed", async ({ page, browser }) => {
  test.setTimeout(240_000); // long: issue, email, code, sign, then the initial fees email
  activateNotifications();
  const admin = await createAdmin("loo-sign");
  const standard = seedSlitLetter();
  const agency = wfAgency("loo sign");
  sql(`update public.agencies set business_email = 'office.${agency.slice(0, 8)}@example.test' where id = '${agency}'`);
  const tag = person("loo-sign").local.slice(-6);
  const course = `c-${tag}`, slug = `msf${tag}-certificate-iii-in-glass-and-glazing`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', '${slug}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing', 'Published', '0803', '511111', 'Certificate III')`);
  staffCourse(course);
  const values = { title: "Miss", first_name: "Hima", middle_name: "G", last_name: "Patel", dob: "1995-03-13", nationality: "India", passport_number: "P0000000",
    au_street: "10 Example Gra", au_suburb: "Tarneit", au_state: "VIC", au_zip: "3029", preferred_intake: "December 2026" };
  const student = `hima.sign.${tag}@example.test`;
  const id = wfApplication(agency, "submitted", `Hima Sign ${tag}`, { student_email: student, intake: "December 2026", data: JSON.stringify({ values: { ...values, ...SLIT_STUDENT } }) });
  // APP-COURSE-CHECK: a course stored by slug before the check (old rows are kept as they are).
  sql(`begin; alter table public.enrollment_application_courses disable trigger portal_course_exists; select set_config('portal.draft_command', '${id}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${id}', '${slug}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing'); alter table public.enrollment_application_courses enable trigger portal_course_exists; commit;`);
  completeCourseSetup(id, course);
  const reference = sql(`select coalesce(nullif(reference, ''), left(id::text, 8)) from public.enrollment_applications where id = '${id}'`);

  // Staff issue the letter as before (with a message), CC to the agency.
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement"); void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-pages", /^[1-9][0-9]?$/, { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0);
  await drawer.getByTestId("offer-orientation").fill(orientationDay());
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await drawer.locator("#offer-message").fill("Welcome to SLIT");
  await drawer.getByLabel(/Note to issue anyway/).fill("Checked with the student");
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");

  // The signing places were read from the letter: initials on every page, the signature and date at "Student Signature"; no YES / NO.
  await expect.poll(() => sql(`select (sign_layout is not null)::text from public.enrollment_offer_letters where application_id = '${id}'`)).toBe("true");
  const letterText = await pdfPages(letterBytes(id));
  const layout = (type: string) => sql(`select string_agg(f->>'page', ',') from jsonb_array_elements((select sign_layout from public.enrollment_offer_letters where application_id = '${id}')) f where f->>'type' = '${type}'`);
  expect(layout("initials").split(",").length, "initials on every page").toBe(letterText.length);
  const sigPage = Number(layout("signature"));
  expect(letterText[sigPage - 1], "the signature is placed on the page with the signature block").toMatch(/Student Signature/);
  expect(layout("date")).toBe(String(sigPage));
  expect(layout("choice"), "no YES / NO answer").toBe("");
  expect(letterText.join(" "), "no election wording in the letter").not.toMatch(/elect to pay more/i);

  // The email: HTML with the button and the personal link, the PDF attached, the message labelled; the agency copy has the portal link only.
  await sendOfferEmails(id, student);
  const mail = (await offerMails(student)).at(-1)!;
  expect(mail.html ?? "", "an HTML email with the button").toContain("Review and sign your offer");
  expect(mail.text).toMatch(/\/sign#t=[a-f0-9]{64}/);
  expect(mail.text).toContain("Message from admissions:\nWelcome to SLIT");
  expect(mail.attachments.map((a) => a.ContentType)).toEqual(["application/pdf"]);
  const token = linkToken(mail.text);
  expect(sql(`select count(*) from hr.sign_tokens where token_hash = encode(sha256(convert_to('${token}', 'UTF8')), 'hex')`), "only the hash is stored").toBe("1");
  expect(sql(`select count(*) from public.notification_deliveries where body like '%${token}%'`), "the link is in no stored email").toBe("0");
  const office = `office.${agency.slice(0, 8)}@example.test`;
  await expect.poll(async () => { await runNotificationWorker(); return deliveryState(id, office); }, { timeout: 30_000 }).toBe("sent");
  const copy = (await offerMails(office)).at(-1)!;
  expect(copy.text).toContain(`/agency/applications/${id}`);
  expect(copy.text, "the CC never carries the student's link").not.toMatch(/#t=/);

  // A private window: no session. Only the letter, the student's name and the application reference; nothing else of the application.
  const opened = await signing({ action: "open", token });
  expect(opened.status).toBe(200);
  // (no certificateUrl since 2026-11-20: the completion certificate never goes to a link holder; application / onboarding are for agent onboarding only)
  expect(Object.keys(opened.body).sort()).toEqual(["application", "codeTo", "consent", "documentHash", "expiresAt", "fields", "form", "id", "message", "offer", "onboarding", "recipient", "reference", "requireCode", "signedAt", "signers", "state", "title", "url"]);
  expect(opened.body.application ?? null, "nothing of the application form").toBeNull();
  expect(opened.body.onboarding ?? null).toBeNull();
  // DYNAMIC-DOCUMENTS (2026-12-24): "form" lists the questions an agent document's version added for its signer. An offer letter never asks the
  // student any (its open questions go to staff before it is sent), so it is in the answer and empty, as stored.
  expect(opened.body.form, "no added question for the student").toBeNull();
  expect(sql(`select (r.form is null)::text from hr.sign_requests r join public.enrollment_offer_letters l on l.id = r.offer_letter_id where l.application_id = '${id}'`)).toBe("true");
  expect(opened.body.offer).toEqual({ studentName: expect.stringContaining("Hima"), applicationReference: reference, prepaidMore: null });
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/sign#t=${token}`);
  await expect(visitor.getByTestId("offer-summary")).toContainText(reference);
  await expect(visitor.getByTestId("offer-summary")).toContainText("Hima");
  await shot(visitor, "offer-sign-open");
  // OFFER-SIGN-NO-CODE (owner 2026-12-15): the offer letter is signed from the link alone; no email code step, no code email.
  expect(opened.body.requireCode, "no email code for an offer letter").toBe(false);
  const before = (await hrMails(student)).filter((m) => m.subject === "Your signing code").length;
  await expect(visitor.getByTestId("offer-choices"), "no pay-more answer on the signing page").toHaveCount(0);
  await expect(visitor.getByTestId("send-code")).toHaveCount(0);
  await expect(visitor.getByTestId("code-check")).toHaveCount(0);
  expect(String((await signing({ action: "code_send", token })).body.error), "the code action is refused for an offer letter").toMatch(/No code is needed/);
  await visitor.getByTestId("consent").check();
  await shot(visitor, "offer-sign-ready");
  // on a phone the button is in the bar at the bottom of the screen
  await visitor.getByTestId("sign-submit").or(visitor.getByTestId("bottom-bar").getByRole("button", { name: "Sign and accept" })).filter({ visible: true }).click();
  await expect(visitor.getByTestId("offer-signed")).toBeVisible({ timeout: 60_000 });
  await expect(visitor.getByTestId("download-signed")).toHaveText(/Download signed copy/);
  await shot(visitor, "offer-sign-done");
  expect((await hrMails(student)).filter((m) => m.subject === "Your signing code").length, "no code email was sent").toBe(before);

  // Offer accepted through the applicant's path; the signed letter and certificate on the application; staff and the agent are told.
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_accepted");
  expect(sql(`select accepted_via || '|' || coalesce(prepaid_more, '-') || '|' || (signed_content is not null)::text || '|' || (certificate_content is not null)::text || '|' || (signed_sha256 = encode(sha256(signed_content), 'hex'))::text from public.enrollment_offer_letters where application_id = '${id}'`)).toBe("signing|-|true|true|true");
  // OFFER-SIGN-PAY (client 2026-12-16): signing is never held back by payment; right after it the same page shows step 2 "Pay your initial
  // fees" with the full initial fees (set by the server, no amount to choose) and Pay later. No email on signing.
  await expect(visitor.getByTestId("pay-now")).toHaveCount(0);
  const step = visitor.getByTestId("pay-step");
  await expect(step).toBeVisible({ timeout: 30_000 });
  await expect(step.getByTestId("pay-step-now")).toHaveText("$750.00");
  await expect(step.getByTestId("pay-step-after")).toHaveCount(0);
  await expect(step.getByTestId("pay-step-pay")).toHaveText(/Pay \$750\.00/);
  await expect(step.getByTestId("pay-step-later")).toBeVisible();
  await expect(visitor.getByTestId("signing-steps")).toContainText("Pay initial fees");
  await shot(visitor, "offer-sign-pay-step");
  expect(sql(`select count(*) from public.payments p join public.enrollment_offer_letters l on p.subject_type = 'sign_request' and p.subject_id = l.signing_request_id where l.application_id = '${id}' and p.status <> 'canceled'`)).toBe("0");
  expect(sql(`select sum(total_cents) || '|' || sum(balance_cents) || '|' || count(*) from public.student_invoices where application_id = '${id}' and initial_fee`), "the course is stored by slug: resolved like the letter (20261211250000)").toBe("75000|75000|1");
  expect(sql(`select count(*) from public.payments where application_id = '${id}'`)).toBe("0");
  await runNotificationWorker();
  expect((await hrMails(student)).filter((m) => /initial fees|payment pending/i.test(m.subject)).length, "no payment email on signing").toBe(0);
  // Signed but not paid: exactly one "Offer letter signed – payment pending" email (after finance.initial_fee_pending_email_minutes), whose
  // personal link opens the same page straight at step 2.
  sql(`update public.enrollment_offer_letters set accepted_at = now() - interval '2 hours' where application_id = '${id}'`);
  sql(`select public.initial_fees_pending_tick()`); sql(`select public.initial_fees_pending_tick()`);
  await expect.poll(async () => { await runNotificationWorker(); return (await hrMails(student)).filter((m) => /^Offer letter signed – payment pending/.test(m.subject)).length; }, { timeout: 30_000 }).toBe(1);
  const pendingMail = (await hrMails(student)).find((m) => /^Offer letter signed – payment pending/.test(m.subject))!;
  expect(pendingMail.text).toContain("To pay now: $750.00");
  const pendingLink = pendingMail.text.match(/\/sign#t=[a-f0-9]{64}/)?.[0] ?? "";
  expect(pendingLink, "a personal link back to the signing page").not.toBe("");
  const back = await (await browser.newContext()).newPage();
  await back.goto(pendingLink);
  await expect(back.getByTestId("pay-step-now")).toHaveText("$750.00", { timeout: 60_000 });
  await back.close();
  // (the admin split and the pay link page: the test "initial payment: ..." below)
  expect(sql(`select action_key || '|' || actor_role from public.enrollment_application_status_history where application_id = '${id}' and new_status = 'offer_accepted'`)).toBe("accept_offer|student");
  expect(sql(`select count(*) from public.admission_event_outbox where application_id = '${id}' and event = 'offer_accepted' and payload->>'via' = 'signing'`)).toBe("1");
  const events = sql(`select string_agg(e.event, ',' order by e.id) from hr.sign_events e join hr.sign_requests r on r.id = e.request_id join public.enrollment_offer_letters l on l.id = r.offer_letter_id where l.application_id = '${id}'`);
  for (const e of ["created", "sent", "link_emailed", "viewed", "signed", "completed"]) expect(events, e).toContain(e);
  expect(events, "OFFER-SIGN-NO-CODE: no code events").not.toMatch(/code_/);
  expect(sql(`select (c.ip is not null)::text || '|' || (c.user_agent is not null)::text from hr.sign_recipients c join hr.sign_requests r on r.id = c.request_id join public.enrollment_offer_letters l on l.id = r.offer_letter_id where l.application_id = '${id}'`)).toBe("true|true");
  const signedText = await pdfPages(letterBytes(id, "signed_content"));
  expect(signedText.length, "the signed letter has the letter's pages").toBe(letterText.length);
  expect(signedText[sigPage - 1]).toContain("Hima G Patel");
  const certificate = (await pdfPages(letterBytes(id, "certificate_content"))).join(" ");
  expect(certificate, "IP address").toContain("IP address");
  expect(certificate, "OFFER-SIGN-NO-CODE: no emailed code").not.toContain("Identity confirmed by emailed code");
  expect(certificate, "no pay-more answer").not.toContain("I elect to pay more");

  // The link again: Already signed, with the download; it cannot sign twice.
  const again = await (await browser.newContext()).newPage();
  await again.goto(`/sign#t=${token}`);
  await expect(again.getByTestId("offer-already-signed")).toBeVisible({ timeout: 60_000 });
  await expect(again.getByTestId("download-signed")).toBeVisible();
  expect((await signing({ action: "sign", token, name: "Hima G Patel", agreed: true, signatureKind: "typed", values: {}, documentHash: opened.body.documentHash })).status).toBe(400);
  datesCase = { id, admin: admin.email };
});

// OFFER-TUITION-BACK (owner 2026-12-17): the tuition is chosen again on Issue offer letter. The agency's scholarship is pre-filled; the
// drawer's fees and the letter show the standard tuition, the scholarship (minus its amount) and the lower tuition; the signed copy keeps
// them (the plan follows the signed offer's tuition: student_payments.sql). A manual tuition waits for the CEO and Send stays blocked.
test("OFFER-FEES-FIXED: the offer letter shows the course fees as set on the course, even when the agency has a scholarship; nothing about the fees can be changed when issuing", async ({ page }) => {
  test.setTimeout(300_000);
  activateNotifications();
  const admin = await createAdmin("loo-tuition");
  const adminAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
  sql(`insert into public.cms_permissions(user_id, permission) values ('${adminAuth}', 'finance.ceo') on conflict do nothing`);
  seedSlitLetter();
  const agency = wfAgency("loo tuition");
  sql(`update public.agencies set scholarship_name = 'ZZ Agency award', scholarship_cents = 150000 where id = '${agency}'`);
  const tag = person("loo-tuit").local.slice(-6);
  const course = `t-${tag}`, slug = `msf${tag}-certificate-iii-in-glass-and-glazing`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', '${slug}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing', 'Published', '0399', '332211', 'Certificate III')`);
  staffCourse(course);
  // The default letter with the tuition rows 20261217170000 puts in hosted's Student Offer Letter (the lab's SLIT letter has none).
  const rows = (cell: string) => `<p>{{#each courses}}</p><table><tbody><tr><td colspan="2" ${cell}>{{#if discount}}</td></tr><tr><td ${cell}><p>Standard Tuition Fee:</p></td><td ${cell}><p>{{fees.standard_tuition}}</p></td></tr><tr><td ${cell}><p>{{fees.scholarship_label}}:</p></td><td ${cell}><p>– {{fees.scholarship_amount}}</p></td></tr><tr><td colspan="2" ${cell}>{{/if}}</td></tr><tr><td ${cell}><p>Tuition Fee:</p></td><td ${cell}><p>{{fees.tuition}}</p></td></tr></tbody></table><p>{{/each}}</p>`;
  sql(`insert into hr.sign_templates(name, title, body, created_by, kind, audience, category, status, version, roles, fields, signing_mode, expiry_days, reminder_days, body_html, subject, is_default, header_html, footer_html, bracket_variables, payment_enabled, payment_amount_cents, payment_currency, payment_description, payment_timing, header_later_html, use_letterhead)
    select 'E2E LOO tuition ${tag}', t.title, t.body, t.created_by, t.kind, t.audience, t.category, 'active', 1, t.roles, t.fields, t.signing_mode, t.expiry_days, t.reminder_days, t.body_html || '${rows('style="border:1px solid #808080"')}', t.subject, false, t.header_html, t.footer_html, t.bracket_variables, t.payment_enabled, t.payment_amount_cents, t.payment_currency, t.payment_description, t.payment_timing, t.header_later_html, t.use_letterhead
    from hr.sign_templates t where t.category = 'student_offer_letter' and t.name = 'SLIT Letter of Offer and Written Agreement' and t.deleted_at is null limit 1`);
  sql(`update hr.sign_templates set is_default = false where category = 'student_offer_letter' and is_default`);
  sql(`update hr.sign_templates set is_default = true where category = 'student_offer_letter' and name = 'E2E LOO tuition ${tag}' and deleted_at is null`);
  const values = { title: "Miss", first_name: "Tia", middle_name: "", last_name: "Tuition", dob: "1996-05-14", nationality: "India", passport_number: "P0000001",
    au_street: "10 Example Gra", au_suburb: "Tarneit", au_state: "VIC", au_zip: "3029", preferred_intake: "December 2026" };
  const application = (who: string) => {
    const id = wfApplication(agency, "submitted", `${who} ${tag}`, { student_email: `${who.toLowerCase()}.${tag}@example.test`, intake: "December 2026", data: JSON.stringify({ values: { ...values, first_name: who, ...SLIT_STUDENT } }) });
    sql(`begin; select set_config('portal.draft_command', '${id}', true); insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${id}', '${course}', 'MSF${tag}', 'MSF${tag} Certificate III in Glass and Glazing'); commit;`);
    return id;
  };
  const withAward = application("Tia"), manual = application("Mani");
  completeCourseSetup(withAward, course);
  sql(`insert into public.course_fee_items(course_id, item_type, label, amount_cents, included_in_total, refundable) values ('${course}', 'tuition', 'Tuition', 1400000, true, false), ('${course}', 'enrolment', 'Enrolment fee', 25000, true, false), ('${course}', 'material', 'Material fee', 50000, true, false), ('${course}', 'initial_deposit', 'Deposit', 300000, false, false)`);
  const intakeId = sql(`select intake_id from public.enrollment_application_courses where application_id = '${withAward}'`);
  sql(`begin; select set_config('portal.draft_command', '${manual}', true); update public.enrollment_application_courses set intake_id = '${intakeId}' where application_id = '${manual}'; commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);

  // 1. The agency's scholarship is pre-filled; the fees list the standard tuition, the scholarship and the lower tuition.
  await openIssueOffer(page, withAward);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText(`E2E LOO tuition ${tag}`);
  await expect(drawer.locator('[data-testid=offer-fee][data-key="fees.tuition"]')).toContainText("14,000.00", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-fees-note")).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Change tuition|Edit fees/ })).toHaveCount(0);
  await expect(drawer.locator('[data-testid^=offer-tuition], [data-testid=offer-fee-scholarship], [data-testid=offer-fee-discount]')).toHaveCount(0);
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-pages", /^[1-9][0-9]?$/, { timeout: 30_000 });
  await shot(page, "offer-fees-fixed");
  // The database no longer lets the app set a per-offer tuition.
  const client = await signedInClient(admin.email);
  expect((await client.rpc("offer_tuition_set", { p_application: withAward, p_course: course, p_data: { choice: "override", overrideCents: 1000000, reason: "x" } })).error).not.toBeNull();
  // PROMO-RETIRED: no Promo codes view in Finance › Payments, no agency scholarship card on the business; the old calls are refused.
  await page.keyboard.press("Escape");
  await page.goto("/admin/finance/payments?view=promo_codes");
  await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Promo codes", { exact: true })).toHaveCount(0);
  await page.goto(`/admin/businesses/${agency}`);
  await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("agency-scholarship")).toHaveCount(0);
  expect((await client.rpc("tuition_promo_admin", { p_action: "list", p_data: {} })).error?.message ?? "").toMatch(/permission denied/);
  expect((await client.rpc("agency_scholarship_admin", { p_action: "get", p_data: { agencyId: agency } })).error?.message ?? "").toMatch(/permission denied/);
  void manual;
});

// APPLICATION-DATES (owner 2026-12-16): the signed application above. The Dates section (collapsed) lists the dates; an Admin corrects the
// offer issue date with a reason: the letter and its signed copy are made again (only the dates differ), the earlier copies are kept and
// listed; a letter whose stored values no longer print the same is not saved and the difference is shown.
let datesCase: { id: string; admin: string } | null = null;
test("application dates: the Dates section corrects the offer dates; the letter and the signed copy are made again with only the dates changed, earlier copies kept", async ({ page }) => {
  test.skip(!datesCase, "needs the signed letter of the offer signing test");
  test.setTimeout(240_000);
  const { id, admin } = datesCase!;
  sql(`begin; set local session_replication_role = replica; update public.enrollment_applications set submitted_at = now() - interval '6 days' where id = '${id}'; commit;`);
  const day = (n: number) => sql(`select (public.course_intake_today() - ${n})::text`);
  const au = (iso: string) => iso.split("-").reverse().join("/");
  await signInThroughTheForm(page, admin);
  await expect(page).toHaveURL(/\/admin/, { timeout: 30_000 });
  await page.goto(`/admin/applications/${id}`);
  const dates = page.getByTestId("application-dates");
  await dates.getByTestId("application-dates-toggle").click();
  const issued = dates.getByTestId("application-date-offer_issued");
  await expect(issued.getByTestId("application-date-value")).toHaveText(au(day(0)), { timeout: 30_000 });
  await expect(dates.getByTestId("application-date-submitted")).toBeVisible();
  await expect(dates.getByTestId("application-date-offer_signed")).toBeVisible();
  // A stored value that no longer prints the same: nothing is saved, the difference is shown.
  const course = sql(`select variable_values->>'course.code_and_name' from public.enrollment_offer_letters where application_id = '${id}'`);
  sql(`update public.enrollment_offer_letters set variable_values = variable_values || '{"course.code_and_name": "Zzchanged course"}' where application_id = '${id}'`);
  await issued.getByTestId("application-date-edit").click();
  await issued.getByTestId("application-date-input").fill(day(2));
  await issued.getByTestId("application-date-reason-kind").selectOption("correction");
  await issued.getByTestId("application-date-reason").fill("E2E letter issued two days earlier");
  await expect(issued.getByTestId("application-date-documents")).toContainText("Offer letter, Signed offer letter");
  await issued.getByTestId("application-date-save").click();
  await expect(dates.getByTestId("application-date-difference")).toContainText("cannot be made again exactly as it is stored", { timeout: 90_000 });
  await expect(dates.getByTestId("application-date-difference")).toContainText("Zzchanged");
  expect(sql(`select count(*) from public.application_date_changes where application_id = '${id}'`), "nothing saved").toBe("0");
  sql(`update public.enrollment_offer_letters set variable_values = variable_values || jsonb_build_object('course.code_and_name', '${course}') where application_id = '${id}'`);
  // OFFER-LETTER-OVERRIDES: a CRICOS code typed for this letter (the course has none): the re-made letter prints the typed value.
  const typedCricos = sql(`select variable_values->>'course.cricos' from public.enrollment_offer_letters where application_id = '${id}'`);
  expect(typedCricos, "the letter prints a CRICOS code").not.toBe("");
  const letterCourse = sql(`select course_id from public.enrollment_application_courses where application_id = '${id}' order by created_at limit 1`);
  sql(`update public.enrollment_offer_letters set manual_values = coalesce(manual_values, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('key', 'course.cricos', 'label', 'CRICOS course code',
    'value', '${typedCricos}', 'raw', '${typedCricos}', 'mode', 'letter', 'override', true)) where application_id = '${id}'`);
  sql(`update public.cms_courses set cricos_course_code = null, cricos = '' where id = '${letterCourse}'`);
  // The correction: the letter and the signed copy made again with the new date only.
  await issued.getByTestId("application-date-save").click();
  await expect(dates.getByTestId("application-dates-log")).toContainText("Offer issued", { timeout: 90_000 });
  await expect(dates.getByTestId("application-dates-log")).toContainText("Correction: E2E letter issued two days earlier");
  await expect(issued.getByTestId("application-date-value")).toHaveText(au(day(2)));
  await expect(dates.getByTestId("application-dates-versions")).toContainText("Offer letter · copy 1");
  await expect(dates.getByTestId("application-dates-versions")).toContainText("Signed offer letter · copy 1");
  await shot(page, "application-dates");
  expect(sql(`select (issued_at at time zone 'Australia/Melbourne')::date::text || '|' || (variable_values->>'offer.date') || '|' || (sha256 = encode(sha256(content), 'hex'))::text
    || '|' || (signed_sha256 = encode(sha256(signed_content), 'hex'))::text from public.enrollment_offer_letters where application_id = '${id}'`)).toBe(`${day(2)}|${au(day(2))}|true|true`);
  expect(sql(`select string_agg(document || ':' || revision, ',' order by document) from public.application_document_versions where application_id = '${id}'`)).toBe("offer_letter:1,signed_offer:1");
  const letter = (await pdfPages(letterBytes(id))).join(" ");
  const signed = (await pdfPages(letterBytes(id, "signed_content"))).join(" ");
  expect(letter, "the letter prints the new date").toContain(au(day(2)));
  expect(letter, "OFFER-LETTER-OVERRIDES the re-made letter keeps the typed CRICOS code").toContain(typedCricos);
  expect(signed, "the signed copy prints the new letter date").toContain(au(day(2)));
  expect(signed, "still signed by the student").toContain("Hima G Patel");
  // The offer signing date: the signed copy made again; it cannot go before the offer was issued.
  const signedRow = dates.getByTestId("application-date-offer_signed");
  await signedRow.getByTestId("application-date-edit").click();
  await signedRow.getByTestId("application-date-input").fill(day(3));
  await signedRow.getByTestId("application-date-reason-kind").selectOption("paper_enrolment");
  await signedRow.getByTestId("application-date-reason").fill("E2E signed on paper");
  await signedRow.getByTestId("application-date-save").click();
  await expect(dates.getByTestId("application-date-error")).toContainText(`cannot be before the offer was issued (${au(day(2))})`, { timeout: 90_000 });
  await signedRow.getByTestId("application-date-input").fill(day(1));
  await signedRow.getByTestId("application-date-save").click();
  await expect(signedRow.getByTestId("application-date-value")).toHaveText(au(day(1)), { timeout: 90_000 });
  expect(sql(`select string_agg(document || ':' || revision, ',' order by document, revision) from public.application_document_versions where application_id = '${id}'`))
    .toBe("offer_letter:1,signed_offer:1,signed_offer:2");
  expect((await pdfPages(letterBytes(id, "signed_content"))).join(" "), "the signed copy prints the corrected signing date").toContain(au(day(1)));
  expect(sql(`select count(*) from hr.sign_recipients c join hr.sign_requests r on r.id = c.request_id join public.enrollment_offer_letters l on l.id = r.offer_letter_id
    where l.application_id = '${id}' and (c.signed_at at time zone 'Australia/Melbourne')::date = public.course_intake_today()`), "the signing record keeps the real time").toBe("1");
});

test("initial payment: accepted offer -> no email; the link asks for the full amount (no choice); an Admin splits $1,000 / $500 with a reason (no email), the link then asks for $1,000; staff record it -> Part-paid, the link shows the $500 left; the status dropdown waits for $500", async ({ page, browser }) => {
  test.setTimeout(240_000); // long: issue, split, the pay link twice, record
  activateNotifications();
  const admin = await createAdmin("init-fees");
  const agency = wfAgency("init fees");
  const tag = person("init-fees").local.slice(-6);
  const course = `c-if${tag}`;
  const student = `ifees.${tag}@example.test`;
  const id = wfApplication(agency, "submitted", `Ivy Fees ${tag}`, { student_email: student });
  // Fixtures written with triggers off (course staff and statuses are not what this test is about); the acceptance below fires them.
  sql(`insert into public.cms_courses(id, slug, code, name, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values ('${course}', 'if${tag}-cert', 'IF${tag}', 'IF${tag} Certificate III', 'Published', '0803', '511111', 'Certificate III')`);
  sql(`insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment) values ('${course}', null, 'enrolment', 'Enrolment fee', 50000, 'gst_free'), ('${course}', null, 'material', 'Material fee', 100000, 'gst_free')`);
  sql(`begin; set local session_replication_role = replica;
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values ('${id}', '${course}', 'IF${tag}', 'IF${tag} Certificate III');
    update public.enrollment_applications set status = 'offer_accepted' where id = '${id}';
    insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, issued_at, payment_amount_cents, variable_values)
      values ('${id}', 'upload', 'student', 'offer.pdf', 8, repeat('e', 64), '\\x255044462d312e34'::bytea, now(), 150000, '{}');
    commit;`);
  sql(`update public.enrollment_offer_letters set accepted_at = now(), accepted_via = 'signing' where application_id = '${id}'`);
  expect(sql(`select sum(total_cents) || '|' || sum(balance_cents) || '|' || count(*) from public.student_invoices where application_id = '${id}' and initial_fee`)).toBe("150000|150000|1");
  expect(sql(`select count(*) from public.payments where application_id = '${id}'`), "no payment (no Stripe session) before the link is used").toBe("0");
  await runNotificationWorker();
  expect((await hrMails(student)).length, "OFFER-SIGN-PAY: no email on signing").toBe(0);
  const payPath = `/pay/${sql(`select token from public.initial_fee_links where application_id = '${id}'`)}`;
  // The applicant's pay link: no sign-in; the full amount, set by the server; no amount to choose.
  const payer = await (await browser.newContext()).newPage();
  await payer.goto(payPath);
  await expect(payer.getByTestId("pay-step-now")).toHaveText("$1,500.00", { timeout: 30_000 });
  await expect(payer.getByTestId("pay-step-after")).toHaveCount(0);
  await expect(payer.getByTestId("pay-link-amount-input"), "no amount picker any more").toHaveCount(0);
  await shot(payer, "initial-payment-pay-link");
  expect(sql(`select count(*) from public.payments where application_id = '${id}'`), "still no payment before Pay").toBe("0");
  // Staff: one line on the application, the status dropdown and the line under the status.
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/applications/${id}`);
  const fees = page.getByTestId("initial-fees-card");
  await expect(fees.getByTestId("initial-fees-state")).toHaveText("Offer signed · payment pending", { timeout: 30_000 });
  // APPLICATION-STATUS-DECLUTTER: a grey icon beside the badge with the amounts in its tooltip; the gate shows inside the badge's menu
  const dot = page.getByTestId("initial-payment-dot").first();
  await expect(dot).toHaveAttribute("data-state", "due");
  await expect(dot).toHaveAttribute("title", "Initial payment pending: $0 of $1,500");
  await expect(page.getByTestId("initial-payment-line")).toHaveCount(0);
  await page.getByTestId("status-select").first().click();
  // ONE-STATUS-CONTROL: Issue CoE / VoE is not offered until $500 is received; the dropdown says what it waits for (no disabled items).
  await expect(page.getByTestId("take-action-menu").getByRole("menuitem", { name: /CoE/ })).toHaveCount(0);
  await expect(page.getByTestId("take-action-menu").getByTestId("status-select-hint")).toContainText("$500.00");
  await page.keyboard.press("Escape");
  expect(sql(`select (public.initial_fee_gate('${id}')->>'ok')`), "the CoE / VoE gate waits for $500").toBe("false");
  await fees.getByTestId("initial-fees-details").click();
  const drawer = page.getByTestId("initial-fees-drawer");
  // OFFER-SIGN-PAY: an Admin splits $1,000 now / $500 pending, with a reason; no email; the same link then asks for $1,000
  await drawer.getByTestId("initial-fees-split-open").click();
  const split = page.getByTestId("initial-fees-split-drawer");
  await split.getByTestId("initial-fees-split-amount").fill("1000");
  await expect(split.getByTestId("initial-fees-split-preview")).toContainText("$500.00");
  await split.getByTestId("initial-fees-split-save").click();
  await expect(split.getByTestId("initial-fees-split-error")).toHaveText("Give the reason for the split.");
  await split.getByTestId("initial-fees-split-reason").fill("E2E sponsor pays the rest");
  await split.getByTestId("initial-fees-split-save").click();
  await expect(drawer.getByTestId("initial-fees-note")).toContainText("no email was sent");
  await expect(drawer.getByTestId("initial-fees-due-now")).toContainText("Pay now: $1,000.00");
  await expect(drawer.getByTestId("initial-fees-log")).toContainText("Split: $1,000.00 now, $500.00 pending");
  await runNotificationWorker();
  expect((await hrMails(student)).length, "no email for a split").toBe(0);
  await payer.goto(payPath);
  await expect(payer.getByTestId("pay-step-now")).toHaveText("$1,000.00", { timeout: 30_000 });
  await expect(payer.getByTestId("pay-step-after")).toHaveText("$500.00");
  // Pay: the payment is made for the amount the server says is due now (the lab has no Stripe connection, so Checkout itself does not open)
  await payer.getByTestId("pay-step-pay").click();
  await expect(payer.getByTestId("pay-step-note")).toBeVisible({ timeout: 30_000 });
  expect(sql(`select string_agg(amount_cents::text, ',') from public.payments where application_id = '${id}' and source = 'stripe'`), "the card payment is for $1,000").toBe("100000");
  await drawer.getByTestId("initial-fees-record-open").click();
  const record = page.getByTestId("initial-fees-record");
  await record.getByTestId("initial-fees-amount").fill("1000");
  await record.getByTestId("initial-fees-reference").fill("BT-E2E-1");
  await record.getByTestId("initial-fees-save").click();
  await expect(drawer.getByTestId("initial-fees-note")).toContainText("$1,000.00");
  await expect(drawer.getByTestId("initial-fees-log")).toContainText("Payment recorded");
  await shot(page, "initial-payment-drawer");
  await page.keyboard.press("Escape");
  await expect(fees.getByTestId("initial-fees-state")).toHaveText("Part-paid · $500.00 pending");
  await expect(dot).toHaveAttribute("data-state", "partial");
  await expect(dot).toHaveAttribute("title", "Initial payment part paid: $1,000 of $1,500");
  await page.getByTestId("status-select").first().click();
  await expect(page.getByTestId("take-action-menu").getByRole("menuitem", { name: /CoE/ }).first()).toBeEnabled();
  await expect(page.getByTestId("take-action-menu").getByTestId("status-select-hint")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(sql(`select (public.initial_fee_gate('${id}')->>'ok')`), "Issue CoE / VoE allowed once $500 is received").toBe("true");
  await payer.goto(payPath);
  await expect(payer.getByTestId("pay-step-now")).toHaveText("$500.00", { timeout: 30_000 });
  await expect(payer.getByTestId("pay-step-after")).toHaveCount(0);
});

test("offer signing: a resend replaces the link (the old one shows the friendly page, Request a new link tells admissions); an expired link shows the same page and nothing else, an unknown link the neutral no-longer-available page", async ({ browser }) => {
  activateNotifications();
  const admin = await createAdmin("loo-resend");
  const client = await signedInClient(admin.email);
  const agency = wfAgency("loo resend");
  const tag = person("loo-resend").local.slice(-6);
  const student = `resend.${tag}@example.test`;
  const id = wfApplication(agency, "submitted", `Resend Student ${tag}`, { student_email: student });
  // An uploaded letter of two pages without a signature block, issued without the browser's layout: after the wait, the default places.
  const issued = await client.rpc("portal_offer_letter_issue", { p_application: id, p_source: "upload", p_file_name: "Offer.pdf", p_content_base64: (await offerPdf(2)).toString("base64"),
    p_template: null, p_message: "", p_override_note: "Checked" });
  expect(issued.error?.message ?? "").toBe("");
  sql(`update public.admission_event_outbox set created_at = now() - interval '4 minutes' where application_id = '${id}' and event = 'offer_letter_issued'`);
  await sendOfferEmails(id, student);
  const first = linkToken((await offerMails(student)).at(-1)!.text);
  expect(sql(`select string_agg(type || ':' || page, ',' order by type, page) from hr.sign_fields f join hr.sign_requests r on r.id = f.request_id join public.enrollment_offer_letters l on l.id = r.offer_letter_id where l.application_id = '${id}'`))
    .toBe("date:2,initials:1,initials:2,signature:2");
  expect((await signing({ action: "open", token: first })).status).toBe(200);

  // Resend: a new link; the first one stops working.
  const resent = await client.rpc("change_application_status", { p_application: id, p_action: "resend_offer", p_payload: { note: "" } });
  expect(resent.error?.message ?? "").toBe("");
  await sendOfferEmails(id, student, 2);
  const second = linkToken((await offerMails(student)).at(-1)!.text);
  expect(second).not.toBe(first);
  expect((await signing({ action: "open", token: first })).status).toBe(403);
  expect((await signing({ action: "open", token: second })).status).toBe(200);
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/sign#t=${first}`);
  await expect(visitor.getByTestId("signing-link-problem")).toContainText("This link no longer works");
  await expect(visitor.getByTestId("offer-summary")).toHaveCount(0);
  await visitor.getByTestId("request-new-link").click();
  await expect(visitor.getByTestId("link-requested")).toBeVisible();
  await shot(visitor, "offer-sign-link-problem");
  expect(sql(`select count(*) from hr.sign_notifications n join hr.sign_requests r on r.id = n.request_id join public.enrollment_offer_letters l on l.id = r.offer_letter_id where l.application_id = '${id}' and n.kind = 'link_requested' and n.audience = 'admin'`)).toBe("1");
  expect(sql(`select count(*) from public.portal_audit_log where application_id = '${id}' and action = 'offer_signing_link_requested'`)).toBe("1");

  // Expired: the same friendly page. An unknown link: the neutral "no longer available" page; the API gives it the same answer to link_request.
  sql(`update hr.sign_requests r set expires_at = now() - interval '1 minute' from public.enrollment_offer_letters l where l.id = r.offer_letter_id and l.application_id = '${id}' and r.state in ('sent', 'viewed')`);
  const expired = await (await browser.newContext()).newPage();
  await expired.goto(`/sign#t=${second}`);
  await expect(expired.getByTestId("signing-link-problem")).toContainText("This link no longer works");
  const unknown = "ab".repeat(32);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`/sign#t=${unknown}`);
  // Since 20261120133517 a token that never existed (or whose request was deleted) gets the neutral page, nothing to request.
  await expect(stranger.getByTestId("signing-link-gone")).toContainText("This link is no longer available");
  await expect(stranger.getByTestId("signing-link-problem")).toHaveCount(0);
  expect((await signing({ action: "link_request", token: unknown })).body).toEqual({ requested: true });
});

// UNIT-UPLOADS / UPLOAD-PATHS (owner 2026-12-04): the unit uploader takes a ZIP and several files (junk skipped, a fake refused), the
// server refuses unsafe ZIPs, LMS > Results evidence is checked the same way, and nobody writes to the unit-content bucket directly.
test("unit uploads: ZIP + files through the uploader, unsafe ZIPs and fakes refused, checked Results evidence, no direct bucket upload", async ({ page }) => {
  test.setTimeout(180_000);
  const tag = Date.now().toString(36).toUpperCase();
  const courseId = `course-zz-uploads-${tag.toLowerCase()}`, unitId = `unit-zz-uploads-${tag.toLowerCase()}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
    values ('${courseId}', '${courseId}', 'ZZU${tag}', 'ZZ Upload Course ${tag}', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
    insert into public.cms_course_units(id, course_id, code, name) values ('${unitId}', '${courseId}', 'ZZUP${tag}', 'ZZ upload unit');`);
  const admin = await createAdmin("uploads");
  const fake = Buffer.from("<html><script>alert(1)</script></html>");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/lms/units?course=${encodeURIComponent(courseId)}&unit=${encodeURIComponent(unitId)}`);
  // UPLOAD-ONE-STEP: "Add files or ZIP" opens the picker at once; the list to check appears with the picked files, then "+ Add more".
  await page.getByTestId("unit-add-input").setInputFiles({ name: "ZZ pack.zip", mimeType: "application/zip",
    buffer: Buffer.from(zipSync({ "ZZ Week 2.pdf": PDF, "ZZ Week 1.pdf": PDF, "slides/ZZ Week 3.pdf": PDF, ".DS_Store": new Uint8Array([0, 0, 0, 1]), "__MACOSX/._ZZ Week 1.pdf": new Uint8Array([1]) })) });
  const uploader = page.getByTestId("unit-file-uploader");
  await expect(uploader.getByTestId("uploader-add-more")).toBeEnabled();  // files are taken once the upload rules are read
  await expect(uploader).not.toContainText("Choose ZIP");
  await uploader.getByTestId("uploader-files").setInputFiles([
    { name: "ZZ Week 4.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "ZZ Week 5.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "ZZ Fake.pdf", mimeType: "application/pdf", buffer: fake },
    { name: "ZZ Marking Guide.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  await expect(uploader.getByTestId("uploader-row")).toHaveCount(7);
  // UPLOAD-AI-ONE: an Admin's files start on "AI decides"; this test uploads by hand, with the folders suggested from the names.
  await expect(selectOf(uploader.getByTestId("uploader-row").filter({ hasText: "ZZ Week 4" }).getByTestId("uploader-row-category"))).toHaveValue("ai");
  await choose(uploader.getByTestId("uploader-category"), { value: "named" });
  // UPLOAD-REVIEW: each file gets the folder the rules suggest (the marking guide: Assessor Resources), with the reason.
  await expect(selectOf(uploader.getByTestId("uploader-row").filter({ hasText: "ZZ Marking Guide" }).getByTestId("uploader-row-category"))).toHaveValue("assessor");
  await expect(selectOf(uploader.getByTestId("uploader-row").filter({ hasText: "ZZ Week 4" }).getByTestId("uploader-row-category"))).toHaveValue("learning");
  await expect(uploader.getByTestId("uploader-skipped")).toContainText("Hidden or system file");
  await uploader.getByTestId("uploader-save").click();
  await expect(uploader.getByTestId("uploader-summary")).toContainText("6 added", { timeout: 60_000 });
  await expect(uploader.getByTestId("uploader-row").filter({ hasText: "not a real .pdf" })).toHaveCount(1);
  await shot(page, "unit-uploads-results");
  expect(sql(`select string_agg(title, ',' order by sort) from public.unit_contents where unit_id = '${unitId}' and title like 'ZZ Week%'`)).toBe("ZZ Week 1,ZZ Week 2,ZZ Week 3,ZZ Week 4,ZZ Week 5");
  expect(sql(`select title || ':' || visible_to_students from public.unit_contents where unit_id = '${unitId}' and title like '%Marking%'`)).toBe("Assessor Resources: ZZ Marking Guide:false");

  const client = await signedInClient(admin.email);
  const token = (await client.auth.getSession()).data.session?.access_token ?? "";
  const send = async (meta: Record<string, unknown>, name: string, bytes: Uint8Array) => {
    const body = new FormData();
    body.set("meta", JSON.stringify(meta));
    body.set("file", new Blob([bytes]), name);
    const reply = await fetch(`${E2E_API_URL}/functions/v1/unit-content-upload`, { method: "POST", headers: { Authorization: `Bearer ${token}`, apikey: E2E_ANON_KEY }, body });
    return { status: reply.status, body: await reply.json() as { message?: string; path?: string; results?: { ok: boolean; error?: string }[] } };
  };
  const zipMeta = (entry: string) => ({ unitId, category: "learning", mode: "zip", items: [{ entry, title: "ZZ refused", description: "", visible: true, sort: 99 }] });
  const slip = await send(zipMeta("../ZZ evil.pdf"), "slip.zip", zipSync({ "../ZZ evil.pdf": PDF }));
  expect(slip.status).toBe(422);
  expect(slip.body.message).toContain("unsafe path");
  const bomb = await send(zipMeta("ZZ bomb.pdf"), "bomb.zip", zipSync({ "ZZ bomb.pdf": new Uint8Array(20_000_000) }));
  expect(bomb.status).toBe(422);
  expect(bomb.body.message).toContain("ZIP bomb");

  // Outcome evidence (LMS > Results): stored after the same checks, under the unit's outcome-evidence folder; a fake is refused.
  const studentId = "5a000000-0000-4000-8000-000000000001";
  const evidence = await send({ unitId, studentId, mode: "evidence" }, "ZZ RPL evidence.pdf", PDF);
  expect(evidence.status).toBe(200);
  expect(evidence.body.path).toMatch(new RegExp(`^${unitId}/outcome-evidence/${studentId}/[0-9a-f-]{36}-ZZ-RPL-evidence\\.pdf$`));
  const fakeEvidence = await send({ unitId, studentId, mode: "evidence" }, "ZZ fake evidence.pdf", fake);
  expect(fakeEvidence.status).toBe(422);
  expect(fakeEvidence.body.message).toContain("not a real .pdf");

  // The bucket takes no browser upload, not even from an Admin: every file passes the function's checks.
  const direct = await client.storage.from("unit-content").upload(`${unitId}/ZZ-direct.pdf`, new Blob([PDF], { type: "application/pdf" }));
  expect(direct.error, "a direct upload to unit-content is refused").not.toBeNull();
  expect(sql(`select count(*) from public.unit_contents where unit_id = '${unitId}' and title like 'ZZ refused%'`)).toBe("0");
  expect(sql(`select count(*) from storage.objects where bucket_id = 'unit-content' and name like '${unitId}/%ZZ-%' and name not like '%outcome-evidence%'`)).toBe("6");
});

// UPLOAD-REVIEW (owner 2026-12-04): AI Bulk Upload files nothing by itself. The review table shows the folder the rules suggest, the units in
// every course that has the unit (untick a course), and "Show to students" ticked only for Learning Materials / Self-Assessment; Confirm files
// them. The unit's list then shows each file's visibility, with one-click Show / Hide and Move to, all logged.
test("upload review: suggested folders, units per course, Show to students, live at once, visibility labels, one-click show / hide and move", async ({ page }) => {
  test.setTimeout(120_000);
  const tag = Date.now().toString(36).toUpperCase();
  const low = tag.toLowerCase(), code = `ZZRV${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values
      ('course-zz-review1-${low}', 'course-zz-review1-${low}', 'ZZR1${tag}', 'ZZ Review One ${tag}', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III'),
      ('course-zz-review2-${low}', 'course-zz-review2-${low}', 'ZZR2${tag}', 'ZZ Review Two ${tag}', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
    insert into public.cms_course_units(id, course_id, code, name) values ('unit-zz-review1-${low}', 'course-zz-review1-${low}', '${code}', 'ZZ review unit'),
      ('unit-zz-review2-${low}', 'course-zz-review2-${low}', '${code}', 'ZZ review unit');`);
  const admin = await createAdmin("review");
  const job = sql(`insert into public.lms_resource_imports(tenant_id, created_by) values (public.tenant_current(), '${admin.id}') returning id`).split("\n")[0];
  const file = (n: number, name: string, folder: string, category: string, confidentiality: string) => `('${job}', '${name}', 'ZZ pack.zip/${folder}/${name}', '${job}/${n}', 100, 'pdf', 'review', 'sha-zz-${low}-${n}',
    jsonb_build_object('title', '${name}', 'category', '${category}', 'confidentiality', '${confidentiality}', 'unitCode', '${code}', 'courseCode', null, 'confidence', 97))`;
  sql(`insert into public.lms_resource_import_files(import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
    ${file(1, "ZZ Learner Workbook.pdf", "Student", "learning", "student_safe")}, ${file(2, "ZZ Student Assessment Pack.pdf", "Student", "assessment", "mixed")},
    ${file(3, "ZZ Assessment Benchmarks.pdf", "Assessor", "assessor", "assessor_only")}, ${file(4, "ZZ Assessment Instructions.pdf", "Student", "assessment", "student_safe")},
    ${file(5, "ZZ Model Answers.pdf", "Student", "assessor", "assessor_only")}`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/lms/units");
  await page.getByRole("button", { name: "AI Bulk Upload" }).first().click();
  const review = page.getByTestId("upload-review");
  const row = (name: string) => review.getByTestId("upload-review-row").filter({ hasText: name }).filter({ hasText: `names unit ${code}` });
  await expect(row("ZZ Learner Workbook")).toHaveCount(1, { timeout: 30_000 });
  await expect(selectOf(row("ZZ Learner Workbook").getByTestId("upload-review-folder"))).toHaveValue("learning");
  await expect(selectOf(row("ZZ Student Assessment Pack").getByTestId("upload-review-folder"))).toHaveValue("assessment");
  await expect(selectOf(row("ZZ Assessment Benchmarks").getByTestId("upload-review-folder"))).toHaveValue("assessor");
  await expect(selectOf(row("ZZ Assessment Instructions").getByTestId("upload-review-folder"))).toHaveValue("learning");
  // ZIP-FOLDER-RULES (owner 2026-12-04): the folder beats the AI's reading; the reason names the folder.
  await expect(row("ZZ Assessment Instructions").getByTestId("upload-review-reason")).toHaveText("From folder Student/.");
  await expect(row("ZZ Assessment Benchmarks").getByTestId("upload-review-reason")).toHaveText("From folder Assessor/.");
  await expect(row("ZZ Assessment Instructions")).not.toContainText("Check category");
  await expect(row("ZZ Learner Workbook").getByTestId("upload-review-visible")).toBeChecked();
  await expect(row("ZZ Assessment Instructions").getByTestId("upload-review-visible")).toBeChecked();
  // Safety net: model answers in Student/ keep the folder's category, marked Check category, never shown to students.
  await expect(selectOf(row("ZZ Model Answers").getByTestId("upload-review-folder"))).toHaveValue("learning");
  await expect(row("ZZ Model Answers")).toContainText("Check category");
  await expect(row("ZZ Model Answers").getByTestId("upload-review-visible")).toBeDisabled();
  await expect(row("ZZ Model Answers").getByTestId("upload-review-visible")).not.toBeChecked();
  await expect(row("ZZ Student Assessment Pack").getByTestId("upload-review-visible")).toBeDisabled();
  await expect(row("ZZ Student Assessment Pack").getByTestId("upload-review-visible")).not.toBeChecked();
  await expect(row("ZZ Assessment Benchmarks").getByTestId("upload-review-visible")).toBeDisabled();
  // Every course with the unit is ticked; the workbook stays out of the second course.
  await expect(row("ZZ Learner Workbook").getByLabel(`${code} in ZZR2${tag} for ZZ Learner Workbook.pdf`)).toBeChecked();
  await row("ZZ Learner Workbook").getByLabel(`${code} in ZZR2${tag} for ZZ Learner Workbook.pdf`).uncheck();
  await row("ZZ Learner Workbook").scrollIntoViewIfNeeded();
  await shot(page, "upload-review");
  expect(sql(`select count(*) from public.lms_unit_resources where file_id in (select id from public.lms_resource_import_files where import_id = '${job}')`), "nothing saved before Confirm").toBe("0");
  // Confirm files every row in the review table; only ours are checked here.
  await page.getByTestId("upload-review-confirm").click();
  await expect(row("ZZ Learner Workbook")).toHaveCount(0, { timeout: 30_000 });
  const filed = () => sql(`select string_agg(f.name || '@' || c.code || ':' || r.category || ':' || r.audience || ':' || (r.published_at is not null), ',' order by f.name, c.code)
    from public.lms_unit_resources r join public.lms_resource_import_files f on f.id = r.file_id join public.cms_course_units u on u.id = r.unit_id
    join public.cms_courses c on c.id = u.course_id where f.import_id = '${job}'`);
  expect(filed()).toBe([
    `ZZ Assessment Benchmarks.pdf@ZZR1${tag}:assessor:assessor:true`, `ZZ Assessment Benchmarks.pdf@ZZR2${tag}:assessor:assessor:true`,
    `ZZ Assessment Instructions.pdf@ZZR1${tag}:learning:student_staff:true`, `ZZ Assessment Instructions.pdf@ZZR2${tag}:learning:student_staff:true`,
    `ZZ Learner Workbook.pdf@ZZR1${tag}:learning:student_staff:true`,
    `ZZ Model Answers.pdf@ZZR1${tag}:learning:assessor:true`, `ZZ Model Answers.pdf@ZZR2${tag}:learning:assessor:true`,
    `ZZ Student Assessment Pack.pdf@ZZR1${tag}:assessment:staff:true`, `ZZ Student Assessment Pack.pdf@ZZR2${tag}:assessment:staff:true`,
  ].join(","));

  // CONFIRM-CATEGORY fixture: a file held in Learning Materials by the earlier move rule (not read as assessor-only).
  sql(`with f as (insert into public.lms_resource_import_files(import_id, name, source_path, object_path, bytes, extension, state, sha256, result) values
      ('${job}', 'ZZ Held observation.pdf', 'ZZ Held observation.pdf', '${job}/9', 100, 'pdf', 'imported', 'sha-zz-${low}-9',
       jsonb_build_object('title', 'ZZ Held observation', 'category', 'assessment', 'confidentiality', 'mixed', 'unitCode', '${code}')) returning id, sha256)
    insert into public.lms_unit_resources(tenant_id, unit_id, file_id, title, category, audience, security_hold, sha256, published_at)
    select u.tenant_id, u.id, f.id, 'ZZ Held observation', 'learning', 'assessor', true, f.sha256, now() from f, public.cms_course_units u where u.id = 'unit-zz-review1-${low}'`);
  // The unit's list: a visibility label per file, one-click Hide / Show and Move to, each logged with who did it.
  await page.goto(`/admin/lms/units?course=course-zz-review1-${low}&unit=unit-zz-review1-${low}`);
  const item = (name: string) => page.locator("tr").filter({ hasText: name });
  await expect(item("ZZ Learner Workbook").getByTestId("unit-item-visibility")).toHaveText("Visible to students", { timeout: 30_000 });
  // Live at once: no Publish / Unpublish any more.
  await expect(item("ZZ Learner Workbook")).toContainText("Live");
  await expect(item("ZZ Learner Workbook").getByRole("button", { name: /publish/i })).toHaveCount(0);
  await item("ZZ Learner Workbook").getByTestId("unit-item-show").click();
  await expect(item("ZZ Learner Workbook").getByTestId("unit-item-visibility")).toHaveText("Hidden from students");
  await item("ZZ Learner Workbook").getByTestId("unit-item-show").click();
  await expect(item("ZZ Learner Workbook").getByTestId("unit-item-visibility")).toHaveText("Visible to students");
  await expect(item("ZZ Model Answers")).toContainText("Check category");
  await expect(item("ZZ Model Answers").getByTestId("unit-item-visibility")).not.toHaveText("Visible to students");
  // CONFIRM-CATEGORY (owner 2026-12-04): never offered for assessor-only content or Assessor Resources; one click on a held file clears
  // the flag and shows it to students, logged.
  await expect(item("ZZ Model Answers").getByTestId("unit-item-confirm")).toHaveCount(0);
  await expect(item("ZZ Held observation")).toContainText("Check category");
  await expect(item("ZZ Held observation").getByTestId("unit-item-show")).toHaveCount(0);
  await item("ZZ Held observation").getByTestId("unit-item-confirm").click();
  await expect(item("ZZ Held observation").getByTestId("unit-item-visibility")).toHaveText("Visible to students", { timeout: 30_000 });
  await expect(item("ZZ Held observation")).not.toContainText("Check category");
  await expect(item("ZZ Held observation").getByTestId("unit-item-confirm")).toHaveCount(0);
  expect(sql(`select a.action || ':' || (a.detail->>'audienceTo') from public.lms_resource_audit a join public.lms_resource_import_files f on f.id = a.file_id
    where f.name = 'ZZ Held observation.pdf' and f.import_id = '${job}' and a.actor = '${admin.id}'`)).toBe("confirm:student_staff");
  await shot(page, "unit-visibility-labels");
  await choose(item("ZZ Assessment Instructions").getByTestId("unit-item-move"), "self_assessment");
  await expect(item("ZZ Assessment Instructions")).toHaveCount(0);
  expect(filed()).toContain(`ZZ Assessment Instructions.pdf@ZZR1${tag}:self_assessment:student_staff:true`);
  expect(sql(`select string_agg(a.action, ',' order by a.created_at) from public.lms_resource_audit a join public.lms_resource_import_files f on f.id = a.file_id
    where f.import_id = '${job}' and a.actor = '${admin.id}' and a.action in ('hide','show','move')`)).toBe("hide,show,move");
});

// INDUCTION-STUDENTS-TAB + INDUCTION-REMINDER + NEEDS-ATTENTION-ONE (owner 2026-12-21): Inductions › Students lists everyone Awaiting induction,
// earliest planned date first (overdue in red); Remind sends one email through the hub template and records it; a second within 24 hours
// warns; Remind selected sends one each; Add to session opens Change date. Students › one "Needs attention" capsule with a grouped panel;
// row chips say what to do (Start induction; Attach payment plan before Assign batch).
test("Inductions › Students: earliest first with overdue, Remind (one hub email, logged, 24-hour warning), Remind selected, Add to session; Students › one Needs attention with groups and action chips", async ({ page }) => {
  test.setTimeout(420_000);
  const admin = await createAdmin("induction-students");
  const agency = wfAgency("induction students");
  const tag = String(Date.now()).slice(-6);
  const course = `course-ist-e2e-${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
    values ('${course}', '${course}', 'ZZS${tag}', 'ZZ E2E induction students ${tag}', 'Published', 'Face to Face', '0403', '332211', 'Certificate III')`);
  const make = (label: string, status: string, startOffset: number, enrolStatus: string) => {
    const id = wfApplication(agency, "submitted", `IST${tag} ${label}`);
    sql(`set session_replication_role = replica;
      update public.enrollment_applications set status = '${status}' where id = '${id}';
      update public.enrollment_students set email = 'ist${tag}.${label.toLowerCase()}@example.test' where id = (select student_id from public.enrollment_applications where id = '${id}');
      with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('${course}', public.course_intake_today() + ${startOffset}, 'ZZ IST ${label}', 'coe') returning id)
      insert into public.intake_enrolments(intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date)
        select i.id, a.student_id, a.id, '${course}', 'CoE', '${enrolStatus}', public.course_intake_today(), public.course_intake_today() + ${startOffset}, public.course_intake_today() + ${startOffset}
        from i, public.enrollment_applications a where a.id = '${id}';
      set session_replication_role = origin;`);
    return id;
  };
  const late = make("Late", "awaiting_induction", -5, "tentative");      // start 5 days ago: overdue
  const booked = make("Booked", "awaiting_induction", 20, "tentative");  // in a session in 3 days
  const later = make("Later", "awaiting_induction", 10, "tentative");    // start in 10 days, not in a session
  const setup = make("Setup", "active", -30, "active");                  // inducted, active, no batch, no plan
  const session = sql(`insert into public.induction_sessions(starts_at, ends_at, started_by, started_by_name, name)
    values (((public.course_intake_today() + 3) + time '10:00') at time zone 'Australia/Melbourne', ((public.course_intake_today() + 3) + time '12:00') at time zone 'Australia/Melbourne',
      '${admin.id}', 'E2E Admin', 'IST${tag} session') returning id`).split("\n")[0];
  sql(`insert into public.induction_session_expected(session_id, application_id) values ('${session}', '${booked}')`);
  const sentFor = (id: string) => sql(`select (select count(*) from public.enrollment_application_status_history where application_id = '${id}' and action_key = 'induction_reminder') || '|'
    || (select count(*) from public.notification_deliveries where application_id = '${id}' and hub_message_id is not null) || '|'
    || (select count(*) from public.comm_messages m join public.notification_deliveries d on d.hub_message_id = m.id where d.application_id = '${id}' and m.template_key = 'induction_reminder')`);

  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/lms/inductions?tab=students");
  await expect(page.getByTestId("inductions-tab-students")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("inductions-tab-students")).toContainText(/\d+/);
  await page.getByTestId("induction-students-search").fill(`IST${tag}`);
  const rows = page.getByTestId("induction-student-row");
  await expect(rows).toHaveCount(3);
  // earliest planned date first: overdue start, then the session in 3 days, then the start in 10 days
  expect(await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-application")))).toEqual([late, booked, later]);
  await expect(rows.nth(0).getByTestId("induction-student-overdue")).toHaveText("5 days overdue");
  await expect(rows.nth(0).getByTestId("induction-student-date")).toContainText(/^Start \d{1,2} [A-Z][a-z]{2}/);
  await expect(rows.nth(1).getByTestId("induction-student-date")).toContainText(/^Session \d{1,2} [A-Z][a-z]{2}.* · Morning/);
  await expect(rows.nth(1).getByTestId("induction-student-session")).toContainText(`IST${tag} session`);
  await expect(rows.nth(1).getByTestId("induction-student-session")).toContainText("Not joined yet");
  await expect(rows.nth(2).getByTestId("induction-student-session")).toHaveText("Not in a session");
  await expect(rows.nth(0).getByTestId("induction-student-reminded")).toHaveText("Never");
  // filters: Overdue only, Not in a session only
  await page.getByTestId("induction-students-overdue").click();
  await expect(rows).toHaveCount(1);
  await page.getByTestId("induction-students-overdue").click();
  await page.getByTestId("induction-students-no-session").click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId("induction-students-no-session").click();
  await shot(page, "induction-students-tab");

  // Remind one: the hub template with the session's Melbourne date and time; one email, in the hub and the student's history
  await rows.nth(1).getByTestId("induction-student-remind").click();
  const remind = page.getByTestId("induction-remind-drawer");
  await expect(remind.getByTestId("induction-remind-subject")).toContainText("Reminder: your induction at");
  await expect(remind.getByTestId("induction-remind-body")).toContainText("(Melbourne time)");
  await expect(remind.getByTestId("induction-remind-body")).toContainText(`IST${tag} session`);
  await expect(remind.getByTestId("induction-remind-to")).toContainText(`ist${tag}.booked@example.test`);
  await expect(remind.getByTestId("induction-remind-recent")).toHaveCount(0);
  await shot(page, "induction-remind-preview");
  await remind.getByTestId("induction-remind-send").click();
  await expect(page.getByText(`Reminder sent to IST${tag} Booked.`)).toBeVisible();
  await expect(remind).toHaveCount(0);
  expect(sentFor(booked)).toBe("1|1|1");
  await expect(rows.nth(1).getByTestId("induction-student-reminded")).toHaveText("Reminded today");
  // within 24 hours: a warning, not a block
  await rows.nth(1).getByTestId("induction-student-remind").click();
  await expect(remind.getByTestId("induction-remind-recent")).toHaveText(/Reminded today already – send again\?/);
  await expect(remind.getByTestId("induction-remind-send")).toBeEnabled();
  await expect(remind.getByTestId("induction-remind-send")).toHaveText(/Send again/);
  await remind.getByRole("button", { name: "Cancel" }).click();
  expect(sentFor(booked)).toBe("1|1|1");

  // Remind selected: one email each
  await rows.nth(0).getByRole("checkbox").check();
  await rows.nth(2).getByRole("checkbox").check();
  await page.getByTestId("induction-students-remind-selected").click();
  await expect(remind.getByTestId("induction-remind-list").locator("li")).toHaveCount(2);
  await expect(remind.getByTestId("induction-remind-body")).toContainText("The college will confirm your induction time.");
  await remind.getByTestId("induction-remind-send").click();
  await expect(page.getByText("Reminder sent to 2 students.")).toBeVisible();
  expect(sentFor(late)).toBe("1|1|1");
  expect(sentFor(later)).toBe("1|1|1");
  expect(sentFor(booked)).toBe("1|1|1");

  // Add to session: the Change date panel, here into the booked student's session
  await rows.nth(2).getByTestId("induction-student-add-session").click();
  const add = page.getByTestId("induction-student-session-drawer");
  const panel = add.getByTestId("change-date-panel");
  const day = sql(`select to_char(public.course_intake_today() + 3, 'YYYY-MM-DD')`);
  await panel.getByTestId("change-date-day").fill(day);
  await panel.getByTestId("change-date-start").fill("10:00");
  await panel.getByTestId("change-date-end").fill("12:00");
  await panel.getByTestId("change-date-reason").fill("E2E joins the planned session");
  if (await panel.getByTestId("change-date-early").isVisible()) await panel.getByTestId("change-date-early-ok").check();
  await panel.getByTestId("change-date-save").click();
  await expect(add).toHaveCount(0);
  await expect(rows.nth(2).getByTestId("induction-student-session")).toContainText(/IST.* session|Induction/);
  // Open student: the record drawer over this screen
  await rows.nth(0).getByTestId("induction-student-open").click();
  await expect(page).toHaveURL(/\/admin\/lms\/inductions\?.*drawer=/);
  await page.goto("/admin/lms/inductions?tab=students");

  // Students: one Needs attention capsule (no separate setup capsule), grouped panel, chips in order
  await page.goto("/admin/students?status=all");
  await expect(page.getByTestId("filter-setup")).toHaveCount(0);
  await page.getByTestId("filter-attention").click();
  const groups = page.getByTestId("attention-panel");
  await expect(groups.getByTestId("attention-group-induction")).toContainText("Start induction");
  await expect(groups.getByTestId("attention-group-plan")).toContainText("Attach payment plan");
  await expect(groups.getByTestId("attention-group-batch")).toContainText("Assign batch");
  const order = await groups.locator("[data-testid^=attention-group-]").evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
  // the order the work is done in; a group with nobody in it is left out ("Finish induction setup" shows only while somebody has signed and not finished)
  const inOrder = ["induction", "setup", "plan", "batch", "problems", "tasks", "outside", "letters"].map((g) => `attention-group-${g}`);
  expect(order).toEqual(inOrder.filter((g) => order.includes(g)));
  await shot(page, "students-needs-attention-panel");
  const planCount = Number(await groups.getByTestId("attention-group-plan").locator("span").last().innerText());
  await groups.getByTestId("attention-group-plan").click();
  await expect(page).toHaveURL(/attention=plan/);
  const studentRows = page.getByTestId("students-row");
  if (planCount <= 50) await expect(studentRows).toHaveCount(planCount);
  await expect(page.getByTestId("filter-attention")).toContainText("Needs attention · Attach payment plan");
  await page.getByPlaceholder(/Search/).first().fill(`IST${tag}`);
  const mine = studentRows.filter({ hasText: `IST${tag} Setup` });
  await expect(mine).toHaveCount(1);
  const chips = await mine.getByTestId("students-setup").locator("button").allInnerTexts();
  expect(chips.map((c) => c.trim())).toEqual(["Attach payment plan", "Assign batch"]);
  await mine.getByTestId("students-setup-plan").click();
  await expect(page).toHaveURL(/tab=fees/);
  await page.keyboard.press("Escape");
  await page.goto(`/admin/students?status=all&attention=batch&q=IST${tag}`);
  await studentRows.filter({ hasText: `IST${tag} Setup` }).getByTestId("students-setup-batch").click();
  await expect(page.getByTestId("enrol-in-batch")).toBeVisible();
  await page.goto(`/admin/students?status=all&attention=induction&q=IST${tag}`);
  await expect(studentRows).toHaveCount(3);
  await expect(studentRows.first().getByTestId("students-induction-capsule")).toHaveText("Start induction");
  await shot(page, "students-attention-chips");
  void setup;
});

// APPROVAL-DEEP-LINK + NEEDS-ACTION-COUNT + OVERVIEW-GREETING (owner 2026-12-21): an approval on Overview opens the approval itself (row, name
// and Open), with Approve / Reject right there; after approving: a toast, Back to Overview, the card drops to 0 and the Overview badge equals
// "n things waiting". The approval email's link and a pasted link open the same approval; one decided by someone else says who and when.
test("Overview approvals: row / Open open the approval itself, approve -> toast, Back to Overview, count and badge match; email link and pasted link; already handled shows who", async ({ page }) => {
  test.setTimeout(420_000);
  const admin = await createAdmin("approval-ceo");
  sql(`insert into public.cms_permissions(user_id, permission) values ('${admin.id}', 'finance.ceo') on conflict do nothing`);
  const agency = wfAgency("approval deep link");
  const tag = String(Date.now()).slice(-6);
  const app = wfApplication(agency, "submitted", `APR${tag} Student`);
  const student = sql(`select student_id from public.enrollment_applications where id = '${app}'`);
  // other CEO approvals from earlier runs would crowd the card: close them
  sql(`update public.finance_approvals set status = 'cancelled' where status = 'pending' and role = 'ceo'`);
  const ask = (label: string) => {
    sql(`select public.finance_approval_request('plan_activation', gen_random_uuid(), 'approve', array['ceo'], 'More instalments: ZZ ${label} APR${tag}: 12 instalments. Reason: ZZ e2e', '/admin/students/${student}?tab=payments')`);
    return sql(`select id from public.finance_approvals where summary like '%ZZ ${label} APR${tag}%' order by requested_at desc limit 1`);
  };
  const first = ask("first");
  // the approval email links to the approval itself
  expect(sql(`select count(*) from public.notification_deliveries where recipient_email = '${admin.email}' and body like '%/admin/students/${student}?tab=payments&approval=${first}%'`)).toBe("1");

  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: /^Welcome back/ })).toHaveText("Welcome back"); // the e2e login is named "E2E Admin": not a first name
  const card = page.getByTestId("needs-item-planChangesCeo");
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId("needs-item-profile")).toHaveText("View profile");
  // the row (with the student's name) opens the approval over Overview
  await card.getByTestId("needs-item-link").click();
  await expect(page).toHaveURL(/\/admin\?.*drawer=.*approval/);
  const drawer = page.getByTestId("approval-deep-drawer");
  await expect(drawer.getByTestId("approval-deep-summary")).toContainText(`ZZ first APR${tag}`);
  await expect(drawer.getByTestId("approval-deep-approve")).toBeVisible();
  await expect(drawer.getByTestId("approval-deep-reject")).toBeDisabled(); // a reason first
  await shot(page, "approval-deep-link");
  await drawer.getByTestId("approval-deep-approve").click();
  await expect(drawer.getByTestId("approval-deep-done")).toContainText("Approved");
  await expect(page.getByText(/^Approved: /)).toBeVisible();
  expect(sql(`select status from public.finance_approvals where id = '${first}'`)).toBe("approved");
  await drawer.getByTestId("approval-deep-back").click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId("needs-item-planChangesCeo")).toHaveCount(0);
  // the Overview badge is the same number as "n things waiting"
  const waiting = async () => { const t = await page.getByText(/^(\d+ things? waiting|All clear)$/).innerText(); return t === "All clear" ? "" : t.split(" ")[0]; };
  const badge = async () => { const b = page.locator("nav.admin-nav a[href$='/admin'] .admin-nav-badge"); return (await b.count()) ? (await b.innerText()).trim() : ""; };
  await expect.poll(async () => `${await badge()}=${await waiting()}`).toMatch(/^(\d*)=\1$/);

  // Open on the item opens the approval too; View profile opens the plain profile
  const second = ask("second");
  await page.goto("/admin");
  await page.getByTestId("needs-item-planChangesCeo").getByTestId("needs-item-open").click();
  await expect(page.getByTestId("approval-deep-drawer").getByTestId("approval-deep-summary")).toContainText(`ZZ second APR${tag}`);
  await page.goto("/admin");
  await page.getByTestId("needs-item-planChangesCeo").getByTestId("needs-item-profile").click();
  await expect(page).toHaveURL(new RegExp(`drawer=[^&]*${student}`));
  await expect(page.getByTestId("approval-deep-drawer")).toHaveCount(0);
  // a pasted link (or the email's) opens the same approval on its own page
  await page.goto(`/admin/students/${student}?tab=payments&approval=${second}`);
  await expect(page.getByTestId("approval-deep-drawer").getByTestId("approval-deep-approve")).toBeVisible();
  await expect(page.getByTestId("folder-payments")).toHaveAttribute("aria-selected", "true"); // the Payments folder is the one open
  // decided by someone else meanwhile: who and when, no buttons
  sql(`update public.finance_approvals set status = 'approved', decided_by_name = 'ZZ Other CEO', decided_role = 'ceo', decided_at = now() where id = '${second}'`);
  await page.goto(`/admin/students/${student}?tab=payments&approval=${second}`);
  await expect(page.getByTestId("approval-deep-handled")).toContainText(/Already approved by ZZ Other CEO \(CEO\) on \d{2}\/\d{2}\/\d{4} \d{1,2}:\d{2} (am|pm)/);
  await expect(page.getByTestId("approval-deep-approve")).toHaveCount(0);
  await shot(page, "approval-already-handled");
});

// INDUCTION-SETUP-COMPLETE + ADD-STUDENT-ENROLMENT-FORM (owner 2026-12-21): a signed induction is Signed – setup pending until the payment
// plan is confirmed and the training plan allocated (each sent in one email with its PDF when ticked); the last one completes it and the
// student is Active. Add student asks only for the agency and the consultant and opens the enrolment form, which creates the student when
// its personal details are saved; closing before that saves nothing; a taken email is refused there.
test("INDUCTION-SETUP-COMPLETE / ADD-STUDENT-ENROLMENT-FORM: signed – setup pending, confirm plan + allocate training plan complete it; Add student opens the enrolment form", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = await createAdmin("induction-setup");
  const agency = wfAgency("induction setup");
  const tag = String(Date.now()).slice(-6);
  const course = `course-isc-e2e-${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level, predominant_delivery_mode)
    values ('${course}', '${course}', 'ZZI${tag}', 'ZZ E2E induction setup ${tag}', 'Published', 'Face to Face', '0403', '332211', 'Certificate III', 'I');
    insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
      ('unit-isc-a-${tag}', '${course}', 'ISCA${tag}', 'ZZ first unit', 40, '040300', 'Y'), ('unit-isc-b-${tag}', '${course}', 'ISCB${tag}', 'ZZ second unit', 60, '040300', 'Y');
    insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment) values ('${course}', null, 'tuition', 'Tuition fee', 230000, 'gst_free');`);
  const app = wfApplication(agency, "submitted", `ISC${tag} Student`);
  const student = sql(`select student_id from public.enrollment_applications where id = '${app}'`).split("\n")[0];
  const enrolment = sql(`set session_replication_role = replica;
    update public.enrollment_applications set status = 'awaiting_induction' where id = '${app}';
    update public.enrollment_students set email = 'isc${tag}@example.test' where id = '${student}';
    with i as (insert into public.course_intakes(course_id, start_date, end_date, label, study_load) values ('${course}', public.course_intake_today() + 7, public.course_intake_today() + 200, 'ZZ ISC', 'coe') returning id),
    u as (insert into public.intake_units(intake_id, unit_id, start_date, end_date, sort)
          select i.id, x.unit, public.course_intake_today() + x.s, public.course_intake_today() + x.e, x.n from i, (values ('unit-isc-a-${tag}', 7, 60, 1), ('unit-isc-b-${tag}', 61, 200, 2)) x(unit, s, e, n) returning intake_id)
    insert into public.intake_enrolments(intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date, coe_number)
      select i.id, '${student}', '${app}', '${course}', 'CoE', 'tentative', public.course_intake_today(), public.course_intake_today() + 7, public.course_intake_today() + 7, 'E${tag}' from i returning id;`)
    .split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  // signed (a session induction) with its draft plan made at signing: two instalments of 1,150
  sql(`set session_replication_role = replica;
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, discount_percent) values ('${app}', '${course}', 'ZZI${tag}', 'ZZ E2E induction setup ${tag}', 0);
    insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, accepted_at, accepted_via, signing_request_id, issued_at, variable_values)
      values ('${app}', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\\x255044462d312e34'::bytea, now(), 'signing', gen_random_uuid(), now(), '{"fees.tuition": "$2,300.00"}');
    insert into public.application_inductions(application_id, inducted_on, method, recorded_by_name) values ('${app}', public.course_intake_today(), 'session', 'E2E Admin');
    with pl as (insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status, source)
                values ('${student}', '${enrolment}', '${course}', 'ZZ ISC plan', 230000, public.course_intake_today() + 7, 'draft', 'induction') returning id)
    insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date, stage, kind)
      select pl.id, k, 115000, public.course_intake_today() + 30 * (k - 1), public.course_intake_today() + 7 + 30 * (k - 1), 'scheduled', 'tuition' from pl, generate_series(1, 2) k;
    set session_replication_role = origin;`);
  const state = () => sql(`select a.status || '|' || e.status || '|' || (i.completed_at is not null) from public.enrollment_applications a join public.intake_enrolments e on e.application_id = a.id
    join public.application_inductions i on i.application_id = a.id where a.id = '${app}'`).split("\n")[0];
  const mails = (event: string) => sql(`select count(*) from public.notification_deliveries where application_id = '${app}' and event = '${event}'`).split("\n")[0];
  expect(state()).toBe("awaiting_induction|tentative|false");

  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // Students › Needs attention › Finish induction setup: the missing items as chips
  await page.goto(`/admin/students?attention=setup&q=${encodeURIComponent(`ISC${tag}`)}`);
  const setupChips = page.getByTestId("students-setup").first();
  await expect(setupChips.getByTestId("students-setup-signed")).toBeVisible({ timeout: 30_000 });
  await expect(setupChips.getByTestId("students-setup-payment")).toHaveText("Confirm payment plan");
  await expect(setupChips.getByTestId("students-setup-training")).toHaveText("Allocate training plan");
  await shot(page, "induction-setup-students-chips");

  // the student's induction line: Signed – setup pending with the checklist; it is in the Study box of the Qualifications folder (STUDENT-FOUR-FOLDERS)
  const openStudyBox = async () => {
    await page.goto(`/admin/students/${student}`);
    await page.getByTestId("folder-qualifications").click();
    await expect(page.getByTestId("student-study-box")).toBeVisible({ timeout: 30_000 });
  };
  await openStudyBox();
  await expect(page.getByTestId("induction-status-line")).toContainText("Signed – setup pending", { timeout: 30_000 });
  const checklist = page.getByTestId("induction-setup-checklist").first();
  await expect(checklist.getByTestId("induction-setup-item")).toHaveCount(3);
  await expect(checklist.locator('[data-testid="induction-setup-item"][data-done="true"]')).toHaveText(["Induction form signed"]);
  await shot(page, "induction-setup-checklist");

  // Confirm payment plan, Send ticked: one email with the PDF, the plan on Documents; still pending (training plan missing)
  await checklist.getByTestId("induction-setup-attach-plan").click();
  await expect(page.getByTestId("payments-send-plan").locator("input")).toBeChecked({ timeout: 30_000 });
  await shot(page, "induction-setup-confirm-plan");
  await page.getByTestId("payments-activate").click();
  await expect(page.getByText("Plan confirmed: the payment plan PDF is emailed to the student")).toBeVisible({ timeout: 60_000 });
  expect(mails("payment_plan_sent")).toBe("1");
  expect(mails("plan_active")).toBe("0");
  expect(state()).toBe("awaiting_induction|tentative|false");

  // Allocate training plan, Send ticked: the last requirement completes the induction; the student is Active
  await openStudyBox();
  await page.getByTestId("induction-setup-checklist").first().getByTestId("induction-setup-allocate-training").click();
  const drawer = page.getByTestId("training-plan-drawer");
  await expect(drawer.getByTestId("training-plan-unit")).toHaveCount(2, { timeout: 30_000 });
  await expect(drawer.getByTestId("training-plan-send").locator("input")).toBeChecked();
  await shot(page, "induction-setup-training-plan");
  await drawer.getByTestId("training-plan-allocate").click();
  await expect(page.getByText("Training plan allocated: the induction is complete and the student is Active.")).toBeVisible({ timeout: 60_000 });
  expect(state()).toBe("completed|active|true");
  expect(mails("training_plan_sent")).toBe("1");
  expect(sql(`select count(*) from public.qualification_document_sends where enrolment_id = '${enrolment}'`).split("\n")[0]).toBe("2");
  // both PDFs on the student's Documents
  await page.goto(`/admin/students/${student}?tab=documents`);
  await expect(page.getByTestId("student-form-plan")).toHaveCount(2, { timeout: 30_000 });
  await shot(page, "induction-setup-documents");

  // ADD-STUDENT-ENROLMENT-FORM: Add student asks for the agency (and consultant) only, then the enrolment form
  const direct = sql(`select name from public.agencies where is_direct limit 1`).split("\n")[0];
  const fresh = `isc.new.${tag}@example.test`;
  const count = (email: string) => sql(`select count(*) from public.enrollment_students where lower(email) = '${email}'`).split("\n")[0];
  const openAdd = async () => {
    // the record drawer may still be settling its own address: try the list again once
    await page.goto("/admin/students").catch(() => undefined);
    await page.waitForTimeout(1500);
    if (!/\/admin\/students$/.test(new URL(page.url()).pathname)) await page.goto("/admin/students").catch(() => undefined);
    await expect(page.getByRole("button", { name: "Add student" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Add student" }).click();
    await page.getByPlaceholder("Search business name, ABN or consultant").fill(direct.slice(0, 12));
    await page.getByRole("option", { name: new RegExp(direct.slice(0, 12)) }).first().click();
    await expect(page.getByTestId("add-student-direct")).toBeVisible();
    await expect(page.getByTestId("add-student-first-name")).toHaveCount(0);
    await page.getByTestId("add-student-continue").click();
    await expect(page.getByTestId("enrolment-first-step")).toBeVisible({ timeout: 30_000 });
  };
  await openAdd();
  await shot(page, "add-student-enrolment-first-step");
  await page.getByTestId("enrolment-first-name").fill("Zz Isc");
  await page.getByTestId("enrolment-last-name").fill(`New${tag}`);
  await page.locator("#enrolment-email").fill(fresh);
  await page.getByTestId("enrolment-first-cancel").click();
  expect(count(fresh)).toBe("0");                                   // closing before saving keeps nothing
  await openAdd();
  await page.getByTestId("enrolment-first-name").fill("Zz Isc");
  await page.getByTestId("enrolment-last-name").fill(`New${tag}`);
  await page.locator("#enrolment-email").fill(`isc${tag}@example.test`); // the first student's email: in use
  await page.getByTestId("enrolment-last-name").click();
  await expect(page.getByTestId("enrolment-first-step")).toContainText("This email is already in use", { timeout: 30_000 });
  await shot(page, "add-student-email-in-use");
  await page.locator("#enrolment-email").fill(fresh);
  await page.getByTestId("enrolment-last-name").click();
  await expect(page.getByTestId("enrolment-first-save")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("enrolment-first-save").click();
  await expect(page.getByTestId("enrolment-first-step")).toHaveCount(0, { timeout: 60_000 });
  expect(count(fresh)).toBe("1");
  expect(sql(`select count(*) from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = '${fresh}' and a.status = 'draft'`).split("\n")[0]).toBe("1");
  await shot(page, "add-student-wizard-opened");
});

// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the student record as four folders; old ?tab= links land on the right folder and section, Back
// works, the folder cards move with the arrow keys, and nothing scrolls sideways at 390 px. Test student only (ZZ, blackhole address).
test("student record: four folders, old links, Back, keyboard and phone width", async ({ page }) => {
  test.setTimeout(480_000);
  const admin = await createAdmin("four-folders");
  const tag = String(Date.now()).slice(-6);
  const agency = wfAgency("four folders");
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email, phone) values ('${agency}', 'ZZ Folders${tag} Student', 'zzfolders${tag}@blackhole.postmarkapp.com', '0412' || lpad('${tag}', 6, '0')) returning id`).split("\n")[0];
  const conv = sql(`insert into public.comm_conversations(person_kind, person_ref, display_name, email) values ('student', '${student}', 'ZZ Folders${tag} Student', 'zzfolders${tag}@blackhole.postmarkapp.com') returning id`).split("\n")[0];
  sql(`insert into public.comm_messages(conversation_id, direction, channel, subject, body, status, sent_by_name) values
    ('${conv}', 'out', 'note', 'ZZ phoned about the visa', 'Called the student. Link https://example.test/x#t=secret was not read out.', 'recorded', 'ZZ Admin'),
    ('${conv}', 'out', 'sms', 'ZZ class reminder', 'Class tomorrow 9 am', 'queued', 'ZZ Admin')`);
  await page.goto("/login", { timeout: 180_000 });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  const selected = async (f: string) => expect(page.getByTestId(`folder-${f}`)).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  const opened = async (s: string) => expect(page.getByTestId(`section-${s}`).getByRole("button").first()).toHaveAttribute("aria-expanded", "true");

  // every old link lands on its folder and section
  const old: [string, string, string][] = [["profile", "profile", "details"], ["details", "profile", "details"], ["documents", "profile", "files"],
    ["signing", "profile", "signing"], ["axcelerate", "profile", "axcelerate"], ["qualification", "qualifications", "units"], ["units", "qualifications", "units"],
    ["progress", "qualifications", "assessments"], ["certificate", "qualifications", "certificate"], ["payments", "payments", "plan"], ["fees", "payments", "plan"],
    ["commission", "payments", "commission"]];
  for (const [tab, folder, section] of old) {
    await page.goto(`/admin/students/${student}?tab=${tab}`);
    await selected(folder);
    await opened(section);
    await expect(page, `?tab=${tab}`).toHaveURL(new RegExp(`folder=${folder}&section=${section}`));
  }
  await page.goto(`/admin/students/${student}?enrolment=00000000-0000-4000-8000-000000000000`);
  await selected("qualifications");
  // opens on Profile with its first section open; every folder card has a line
  await page.goto(`/admin/students/${student}`);
  await selected("profile");
  await opened("details");
  for (const f of ["profile", "qualifications", "payments", "communications"]) await expect(page.getByTestId(`folder-line-${f}`)).not.toHaveText(/^\s*$/);
  await expect(page.getByTestId("folder-line-qualifications")).toHaveText("Not enrolled yet");
  await shot(page, "student-folder-profile");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await shot(page, "student-folder-profile-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  // a closed section loads nothing until it is opened
  await expect(page.getByTestId("section-applications").getByTestId("student-applications")).toHaveCount(0);
  await page.getByTestId("section-applications").getByRole("button").first().click();
  await expect(page.getByTestId("student-applications")).toBeVisible();
  await expect(page).toHaveURL(/folder=profile&section=applications/);
  // the other folders
  await page.getByTestId("folder-qualifications").click();
  await selected("qualifications");
  await opened("units");
  await expect(page.getByTestId("student-study-box")).toBeVisible();
  await expect(page.getByRole("button", { name: "Enrol in batch" }).first()).toBeVisible();
  await shot(page, "student-folder-qualifications");
  await page.getByTestId("folder-payments").click();
  await opened("plan");
  await shot(page, "student-folder-payments");
  await page.getByTestId("folder-communications").click();
  await opened("all");
  await expect(page.getByTestId("comms-item")).toHaveCount(2);
  await page.getByTestId("comms-filter-note").click();
  await expect(page.getByTestId("comms-item")).toHaveCount(1);
  await page.getByTestId("comms-filter-all").click();
  await page.getByTestId("comms-search").fill("reminder");
  await expect(page.getByTestId("comms-item")).toHaveCount(1);
  await page.getByTestId("comms-search").fill("");
  await shot(page, "student-folder-communications");
  await page.getByTestId("comms-item").filter({ hasText: "ZZ phoned about the visa" }).click();
  const reading = page.getByTestId("comms-drawer");
  await expect(reading).toContainText("[link removed]");
  await expect(reading).not.toContainText("secret");
  await shot(page, "student-folder-communications-message");
  await page.keyboard.press("Escape");
  // Back returns to the folder before
  await page.goBack();
  await selected("payments");
  await page.goBack();
  await selected("qualifications");
  // the arrow keys move between the folder cards
  await page.getByTestId("folder-qualifications").focus();
  await page.keyboard.press("ArrowRight");
  await selected("payments");
  await expect(page.getByTestId("folder-payments")).toBeFocused();


  // in the drawer over the Students list too; no sideways scrolling at 390 px
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/admin/students?student=${student}`);
  const panel = page.getByTestId("student-panel");
  await expect(panel.getByTestId("student-folders")).toBeVisible();
  for (const f of ["profile", "qualifications", "payments", "communications"]) {
    await panel.getByTestId(`folder-${f}`).click();
    await selected(f);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scrolling in ${f}`).toBeLessThanOrEqual(390);
  }
});

// MULTI-COURSE MC-2 (owner 2026-12-23): each course has its own agency. An Admin moves one course to agency B in the Change agency drawer; agency B
// sees that course only (Courses page, its file, its payments) and nothing of agency A; agency A keeps its application and its own course; the
// student sees both courses. Test data only (E2E agencies, blackhole addresses).
test("MC-2: Change agency drawer, agency Courses page, agency A's application and payments, student portal", async ({ page, browser }) => {
  test.setTimeout(600_000);
  const admin = await createAdmin("mc2-agency");
  const tag = String(Date.now()).slice(-6);
  const agencyA = wfAgency(`mc2 A ${tag}`);
  const agencyB = wfAgency(`mc2 B ${tag}`);
  const agentA = await wfPortalUser(`mc2-agent-a-${tag}`, agencyA, "agent");
  const agentB = await wfPortalUser(`mc2-agent-b-${tag}`, agencyB, "agent");
  const agentRowA = sql(`select id from public.agents where profile_id = '${agentA.profile}'`).split("\n")[0];
  const student = sql(`insert into public.enrollment_students(agency_id, agent_id, full_name, email, phone) values ('${agencyA}', ${agentRowA ? `'${agentRowA}'` : "null"}, 'ZZ Multi${tag} Student', 'zzmulti${tag}@blackhole.postmarkapp.com', '0413' || lpad('${tag}', 6, '0')) returning id`).split("\n")[0];
  const studentLogin = await wfPortalUser(`mc2-student-${tag}`, agencyA, "student", student);
  const app = sql(`set session_replication_role = replica;
    insert into public.enrollment_applications(agency_id, assigned_agent_id, created_by, student_id, student_name, student_email, status, data)
    values ('${agencyA}', '${agentA.profile}', '${agentA.profile}', '${student}', 'ZZ Multi${tag} Student', 'zzmulti${tag}@blackhole.postmarkapp.com', 'awaiting_induction', '{"values": {}}') returning id`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  const ids = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-mc2a-${tag}', 'mc2a-${tag}', 'MCA${tag}', 'ZZ First Course ${tag}', 'Published', 'Face to Face'),
      ('course-mc2b-${tag}', 'mc2b-${tag}', 'MCB${tag}', 'ZZ Second Course ${tag}', 'Published', 'Face to Face');
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('course-mc2a-${tag}', current_date - 10, 'ZZ MC A', 'coe'), ('course-mc2b-${tag}', current_date + 300, 'ZZ MC B', 'coe') returning id, course_id),
    e as (insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, application_id, agency_id, agent_id)
      select i.id, '${student}', i.course_id, 'CoE', case when i.course_id like 'course-mc2a%' then 'active' else 'tentative' end, current_date, '${app}', '${agencyA}', ${agentRowA ? `'${agentRowA}'` : "null"} from i returning id, course_id),
    d as (insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, content, copy_state, student_visible)
      select e.id, 'coe', case when e.course_id like 'course-mc2a%' then 'ZZ CoE first' else 'ZZ CoE second' end, 'coe.pdf', 'application/pdf', '\\x25504446', 'copied', true from e returning id),
    p as (insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status)
      select '${student}', e.id, e.course_id, case when e.course_id like 'course-mc2a%' then 'ZZ Plan First' else 'ZZ Plan Second' end, 100000, current_date, 'active' from e returning id)
    select string_agg(e.id::text || '=' || e.course_id, ',') from e`).split("\n").find((l) => l.includes("="))!;
  const first = ids.split(",").find((x) => x.includes("course-mc2a"))!.split("=")[0];
  const second = ids.split(",").find((x) => x.includes("course-mc2b"))!.split("=")[0];

  // 1. Admin: Change agency drawer on the second course
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/students/${student}?enrolment=${second}`);
  await expect(page.getByTestId("folder-qualifications")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  const units = page.getByTestId("section-units");
  await units.getByText("Details", { exact: true }).first().click({ timeout: 60_000 });
  await expect(page.getByText(`E2E mc2 A ${tag}`).first()).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("qualification-change-agency").click();
  await choose(page.getByTestId("qualification-agency"), agencyB);
  await choose(page.getByTestId("qualification-agent"), { index: 1 });
  await expect(page.getByTestId("qualification-agency-save")).toBeDisabled();
  await page.getByTestId("qualification-agency-reason").fill("Second course through agency B");
  await shot(page, "mc2-change-agency-drawer");
  await page.getByTestId("qualification-agency-save").click();
  await expect(page.getByText(`E2E mc2 B ${tag}`).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "mc2-course-agency-changed");

  // 2. Agency B: its Courses page holds the second course only, nothing of agency A
  const bPage = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
  await signInThroughTheForm(bPage, agentB.email);
  await expect(bPage).toHaveURL(/\/agency/, { timeout: 60_000 });
  await bPage.goto("/agency/courses");
  await expect(bPage.getByTestId("agency-course-row")).toHaveCount(1, { timeout: 60_000 });
  await expect(bPage.getByTestId("agency-courses")).toContainText(`ZZ Multi${tag} Student`);
  await expect(bPage.getByTestId("agency-courses")).toContainText(`ZZ Second Course ${tag}`);
  await expect(bPage.getByTestId("agency-courses")).not.toContainText(`ZZ First Course ${tag}`);
  await expect(bPage.getByTestId("agency-courses")).not.toContainText(`E2E mc2 A ${tag}`);
  await bPage.getByTestId("agency-course-row").click();
  const drawerB = bPage.getByTestId("agency-course-drawer");
  await expect(drawerB).toContainText("ZZ CoE second");
  await expect(drawerB).not.toContainText("ZZ CoE first");
  await shot(bPage, "mc2-agency-b-courses");
  await drawerB.getByTestId("agency-course-payments").click();
  await expect(bPage.getByTestId("agent-payments-drawer")).toContainText(/ZZ Plan Second|ZZ Second Course/, { timeout: 30_000 });
  await expect(bPage.getByTestId("agent-payments-drawer")).not.toContainText("ZZ Plan First");
  await shot(bPage, "mc2-agency-b-payments");
  await bPage.goto(`/agency/applications/${app}`);
  await expect(bPage.getByText(`ZZ First Course ${tag}`)).toHaveCount(0);
  await bPage.goto("/agency/applications");
  await expect(bPage.getByText(`ZZ Multi${tag} Student`)).toHaveCount(0, { timeout: 30_000 });

  // 3. Agency A: its existing application and its own course; not agency B's
  const aPage = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
  await signInThroughTheForm(aPage, agentA.email);
  await expect(aPage).toHaveURL(/\/agency/, { timeout: 60_000 });
  await aPage.goto(`/agency/applications/${app}`);
  await expect(aPage.getByTestId("qualification-card")).toContainText(`ZZ First Course ${tag}`, { timeout: 60_000 });
  await expect(aPage.getByTestId("qualification-card")).not.toContainText(`ZZ Second Course ${tag}`);
  await shot(aPage, "mc2-agency-a-application");
  await aPage.goto("/agency/courses");
  await expect(aPage.getByTestId("agency-course-row")).toHaveCount(1, { timeout: 60_000 });
  await aPage.getByTestId("agency-course-row").click();
  await aPage.getByTestId("agency-course-payments").click();
  await expect(aPage.getByTestId("agent-payments-drawer")).toContainText(/ZZ Plan First|ZZ First Course/, { timeout: 30_000 });
  await expect(aPage.getByTestId("agent-payments-drawer")).not.toContainText("ZZ Plan Second");
  await shot(aPage, "mc2-agency-a-payments");

  // 4. The student sees both courses
  const sPage = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
  await signInThroughTheForm(sPage, studentLogin.email);
  await expect(sPage).toHaveURL(/\/agency/, { timeout: 60_000 });
  await sPage.goto(`/agency/applications/${app}`);
  await expect(sPage.getByTestId("qualification-card")).toContainText(`ZZ First Course ${tag}`, { timeout: 60_000 });
  await expect(sPage.getByTestId("qualification-card")).toContainText(`ZZ Second Course ${tag}`);
  await shot(sPage, "mc2-student-both-courses");
  expect(first).not.toBe(second);
});

// MULTI-COURSE MC-3 (owner 2026-12-23): a later course's Fees tab says when its material fee is due and that it waits for the signed offer;
// a later course without a material fee says it is not set (no $0 invoice). Test data only.
test("MC-3: later course material fee on the Fees tab (waiting for the signed offer, not set)", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = await createAdmin("mc3-fees");
  const tag = String(Date.now()).slice(-6);
  const agency = wfAgency(`mc3 ${tag}`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'ZZ Fees${tag} Student', 'zzfees${tag}@blackhole.postmarkapp.com') returning id`).split("\n")[0];
  const ids = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-mc3a-${tag}', 'mc3a-${tag}', 'F3A${tag}', 'ZZ Cert III ${tag}', 'Published', 'Face to Face'),
      ('course-mc3b-${tag}', 'mc3b-${tag}', 'F3B${tag}', 'ZZ Cert IV ${tag}', 'Published', 'Face to Face'), ('course-mc3c-${tag}', 'mc3c-${tag}', 'F3C${tag}', 'ZZ No Material ${tag}', 'Published', 'Face to Face');
    insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment, included_in_total, refundable) values ('course-mc3b-${tag}', 'material', 'Material fee', 50000, 'gst_free', true, false);
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('course-mc3a-${tag}', current_date - 10, 'A', 'coe'),
      ('course-mc3b-${tag}', current_date + 300, 'B', 'coe'), ('course-mc3c-${tag}', current_date + 600, 'C', 'coe') returning id, course_id, start_date)
    insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date)
      select i.id, '${student}', i.course_id, 'CoE', case when i.course_id like 'course-mc3a%' then 'active' else 'tentative' end, current_date, i.start_date from i order by i.start_date;
    set session_replication_role = origin;
    select string_agg(skyline_private.mc_later_fee_prepare(e.id)::text || '=' || e.id || '=' || e.course_id, ',' order by e.course_start_date) from public.intake_enrolments e where e.student_id = '${student}'`)
    .split("\n").find((l) => l.includes("="))!;
  const byCourse = (k: string) => ids.split(",").find((x) => x.includes(`course-mc3${k}`))!.split("=")[1];
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  for (const [k, text] of [["b", /Material fee of \$500\.00 is due when ZZ Cert III .* is completed, or when .*ZZ Cert IV .* starts, whichever is later/], ["c", /Material fee not set for this course/]] as const) {
    await page.goto(`/admin/students/${student}?enrolment=${byCourse(k)}`);
    await expect(page.getByTestId("folder-qualifications")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    await page.getByTestId("section-units").getByText("Fees", { exact: true }).first().click({ timeout: 60_000 });
    await expect(page.getByTestId("qualification-later-fee")).toContainText(text, { timeout: 30_000 });
    if (k === "b") await expect(page.getByTestId("qualification-later-fee")).toContainText("Waiting for the signed offer");
    await shot(page, `mc3-later-fee-${k}`);
  }
});

// MULTI-COURSE MC-4 (owner 2026-12-23): an Admin starts a later course with Start next course: payment plan and training plan required,
// an unpaid material fee needs a reason; the Next course ready task closes. Test data only.
test("MC-4: Start next course (checklist, material fee reason)", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = await createAdmin("mc4-start");
  const tag = String(Date.now()).slice(-6);
  const agency = wfAgency(`mc4 ${tag}`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'ZZ Next${tag} Student', 'zznext${tag}@blackhole.postmarkapp.com') returning id`).split("\n")[0];
  const later = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-mc4a-${tag}', 'mc4a-${tag}', 'N4A${tag}', 'ZZ First ${tag}', 'Published', 'Face to Face'),
      ('course-mc4b-${tag}', 'mc4b-${tag}', 'N4B${tag}', 'ZZ Next ${tag}', 'Published', 'Face to Face');
    insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment, included_in_total, refundable) values ('course-mc4b-${tag}', 'material', 'Material fee', 50000, 'gst_free', true, false);
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('course-mc4a-${tag}', current_date - 200, 'A', 'coe'), ('course-mc4b-${tag}', current_date - 1, 'B', 'coe') returning id, course_id, start_date)
    insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, actual_completion_date, coe_number)
      select i.id, '${student}', i.course_id, 'CoE', case when i.course_id like 'course-mc4a%' then 'completed' else 'tentative' end, current_date - 200, i.start_date,
             case when i.course_id like 'course-mc4a%' then current_date - 2 end, 'ZZ' || left(md5(i.id::text), 6) from i;
    set session_replication_role = origin;
    select e.id from public.intake_enrolments e where e.student_id = '${student}' and e.course_id like 'course-mc4b%'`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  sql(`select skyline_private.mc_later_fee_prepare('${later}'); select skyline_private.mc_next_ready_sweep('${student}');
    insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status)
      values ('${student}', '${later}', 'course-mc4b-${tag}', 'ZZ plan', 0, current_date, 'active');
    insert into public.student_training_plans(intake_enrolment_id, student_id, version, status, units, change_note) values ('${later}', '${student}', 1, 'allocated', '[]', 'ZZ e2e')`);
  expect(sql(`select count(*) from public.qualification_tasks where enrolment_id = '${later}' and kind = 'next_course_ready' and status = 'open'`)).toBe("1");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/students/${student}?enrolment=${later}`);
  await expect(page.getByTestId("folder-qualifications")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await page.getByRole("button", { name: "Start next course" }).click({ timeout: 60_000 });
  const box = page.getByTestId("qualification-start-next");
  await expect(box).toContainText("Payment plan confirmed");
  await expect(box).toContainText("Training plan allocated");
  await expect(box).toContainText("Batch allocated (not yet)");
  const reasons = page.getByTestId("qualification-change-reason");
  if (await reasons.count()) await choose(reasons, { index: 1 });
  await expect(page.getByTestId("qualification-change-save")).toBeDisabled();
  await page.getByTestId("qualification-fee-reason").fill("Paying the material fee at orientation");
  await shot(page, "mc4-start-next");
  await expect(page.getByTestId("qualification-change-save")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("qualification-change-save").click();
  await expect.poll(() => sql(`select status from public.intake_enrolments where id = '${later}'`), { timeout: 30_000 }).toBe("active");
  expect(sql(`select status from public.qualification_tasks where enrolment_id = '${later}' and kind = 'next_course_ready'`)).toBe("done");
  await shot(page, "mc4-started");
});

// MULTI-COURSE MC-5 (owner 2026-12-23): each course has its own CoE; an Admin records a later course's CoE number while it is Tentative. Test data only.
test("MC-5: Record CoE number on a later Tentative course", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = await createAdmin("mc5-coe");
  const tag = String(Date.now()).slice(-6);
  const agency = wfAgency(`mc5 ${tag}`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'ZZ Coe${tag} Student', 'zzcoe${tag}@blackhole.postmarkapp.com') returning id`).split("\n")[0];
  const later = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-mc5a-${tag}', 'mc5a-${tag}', 'C5A${tag}', 'ZZ First ${tag}', 'Published', 'Face to Face'),
      ('course-mc5b-${tag}', 'mc5b-${tag}', 'C5B${tag}', 'ZZ Later ${tag}', 'Published', 'Face to Face');
    with i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('course-mc5a-${tag}', current_date - 30, 'A', 'coe'), ('course-mc5b-${tag}', current_date + 200, 'B', 'coe') returning id, course_id, start_date)
    insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, coe_number)
      select i.id, '${student}', i.course_id, 'CoE', case when i.course_id like 'course-mc5a%' then 'active' else 'tentative' end, current_date - 30, i.start_date,
             case when i.course_id like 'course-mc5a%' then 'ZZA' || left(md5(i.id::text), 6) end from i;
    set session_replication_role = origin;
    select e.id from public.intake_enrolments e where e.student_id = '${student}' and e.course_id like 'course-mc5b%'`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  sql(`insert into public.qualification_later_fees(enrolment_id, student_id, course_id, amount_cents, gst_cents, state) values ('${later}', '${student}', 'course-mc5b-${tag}', null, null, 'waiting_offer')`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/students/${student}?enrolment=${later}`);
  await expect(page.getByTestId("folder-qualifications")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await page.getByRole("button", { name: /More actions/ }).click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Record CoE number" }).click();
  await page.getByTestId("qualification-coe-number").fill(`zzb${tag}`);
  await expect(page.getByTestId("qualification-coe-save")).toBeDisabled();
  await page.getByTestId("qualification-coe-reason").fill("PRISMS CoE for the later course");
  // MC-6: the CoE document and the course dates on it are required
  await expect(page.getByTestId("qualification-coe-save")).toBeDisabled();
  await page.getByTestId("qualification-coe-file").setInputFiles({ name: "zz-coe.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByTestId("qualification-coe-end").fill(sql("select (current_date + 500)::text"));
  await shot(page, "mc5-record-coe");
  await page.getByTestId("qualification-coe-save").click();
  await expect.poll(() => sql(`select coe_number from public.intake_enrolments where id = '${later}'`), { timeout: 30_000 }).toBe(`ZZB${tag}`);
  expect(sql(`select count(*) || '|' || min(v.coe_end - current_date) from public.qualification_coe_versions v join public.intake_enrolment_documents d on d.id = v.document_id where v.enrolment_id = '${later}'`)).toBe("1|500");
  await shot(page, "mc5-coe-recorded");
});

// MULTI-COURSE MC-6 (owner 2026-12-23): Student page > Qualifications > Add another course (drawer, summary before saving, the waiting
// course), its agency uploads its own file (another agency's course file stays hidden), and an Admin cancels a course added by mistake.
// Made-up students only; no email.
// MC-6 screenshots: the visible screen (a full-page capture resizes the window and drops the open drawer on desktop)
const mc6Shot = async (p: import("@playwright/test").Page, name: string, focus?: import("@playwright/test").Locator) => {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["mobile", { width: 390, height: 844 }]] as const) {
    await p.setViewportSize(size);
    await p.waitForTimeout(600);
    if (focus) await focus.scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${dir}/${name}-${label}.png` });
  }
  await p.setViewportSize({ width: 1280, height: 720 });
};
test("MC-6: Add another course, agency files on its own course, cancel a course added by mistake", async ({ page, browser }) => {
  test.setTimeout(600_000);
  const admin = await createAdmin("mc6-add");
  const tag = String(Date.now()).slice(-6);
  const agencyA = wfAgency(`mc6 A ${tag}`);
  const agencyB = wfAgency(`mc6 B ${tag}`);
  const agentA = await wfPortalUser(`mc6-agent-a-${tag}`, agencyA, "agent");
  const agentB = await wfPortalUser(`mc6-agent-b-${tag}`, agencyB, "agent");
  sql(`set session_replication_role = replica;
    insert into public.acm_agreements(agency_id, version, base_status, start_date) values ('${agencyA}', 1, 'active', current_date - 30), ('${agencyB}', 1, 'active', current_date - 30);
    insert into public.agents(business_id, profile_id, full_name, email, status) select '${agencyA}', '${agentA.profile}', 'E2E Agent A ${tag}', '${agentA.email}', 'Active' where not exists (select 1 from public.agents where profile_id = '${agentA.profile}');
    insert into public.agents(business_id, profile_id, full_name, email, status) select '${agencyB}', '${agentB.profile}', 'E2E Agent B ${tag}', '${agentB.email}', 'Active' where not exists (select 1 from public.agents where profile_id = '${agentB.profile}');
    set session_replication_role = origin;`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email, residency_status, sex_code, birth_country_code, home_language_code, indigenous_status_code,
      school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, details)
    values ('${agencyB}', 'ZZ Add${tag} Student', 'zzadd${tag}@blackhole.postmarkapp.com', 'international', 'M', '1101', '1201', '4', '12', '2017', 'N', '01', 'N', 'N',
      jsonb_build_object('first_name', 'ZZ', 'last_name', 'Add${tag}', 'dob', '2000-01-01', 'usi_number', 'ABCDE12345', 'au_street', '1 Test St', 'au_suburb', 'Melbourne', 'au_zip', '3000', 'au_state', 'VIC',
        'passport_expiry', (current_date + 500)::text, 'visa_stay_until', (current_date + 900)::text)) returning id`).split("\n")[0];
  const first = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode, tga_qualification_level) values ('course-mc6a-${tag}', 'mc6a-${tag}', 'A6${tag}', 'ZZ Cert III ${tag}', 'Published', 'Face to Face', 'Certificate III'),
      ('course-mc6b-${tag}', 'mc6b-${tag}', 'B6${tag}', 'ZZ Cert IV ${tag}', 'Published', 'Face to Face', 'Certificate IV');
    update public.cms_courses set entry_requirements = 'Certificate III completed.' where id = 'course-mc6b-${tag}';
    insert into public.course_fee_items(course_id, item_type, label, amount_cents, gst_treatment, included_in_total, refundable) values ('course-mc6b-${tag}', 'material', 'Material fee', 50000, 'gst_free', true, false);
    insert into public.course_intakes(course_id, start_date, end_date, label, study_load) values ('course-mc6b-${tag}', current_date + 330, current_date + 700, 'ZZ Intake B ${tag}', 'coe');
    with i as (insert into public.course_intakes(course_id, start_date, end_date, label, study_load) values ('course-mc6a-${tag}', current_date - 30, current_date + 300, 'ZZ Intake A', 'coe') returning id)
    insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, course_end_date, agency_id, agent_id, agency_confirmed, study_reason_code)
      select i.id, '${student}', 'course-mc6a-${tag}', 'CoE', 'active', current_date - 30, current_date - 30, current_date + 300, '${agencyB}', (select id from public.agents where profile_id = '${agentB.profile}'), true, '01' from i returning id`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  sql(`set session_replication_role = replica; update public.intake_enrolments set status = 'active' where id = '${first}'`);
  const before = sql(`select (select count(*) from public.notification_deliveries) || '|' || (select count(*) from public.enrollment_applications where student_id = '${student}')`);

  // 1. Admin: the drawer, the summary before saving, the waiting course
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/students/${student}?enrolment=${first}`);
  await expect(page.getByTestId("folder-qualifications")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await page.getByTestId("add-another-course").click({ timeout: 60_000 });
  await expect(page.getByTestId("add-course-form")).toBeVisible();
  await expect(page.locator('label[for="add-course-intake"]')).toHaveText("Start");
  await mc6Shot(page, "mc6-add-course-drawer");
  await choose(page.getByTestId("add-course-course"), "course-mc6b-" + tag);
  // COURSE-END-DATE: the first start at least 14 days after is chosen by itself
  await expect(page.getByTestId("add-course-intake")).not.toHaveValue("", { timeout: 30_000 });
  await choose(page.getByTestId("add-course-agency"), agencyA);
  await choose(page.getByTestId("add-course-agent"), { index: 1 });
  await page.getByTestId("add-course-note").fill("Student asked to continue to Cert IV");
  const summary = page.getByTestId("add-course-summary");
  await expect(summary).toContainText(`A6${tag}`, { timeout: 30_000 });
  await expect(page.getByTestId("add-course-gap")).toContainText("30 days between the courses");
  await expect(page.getByTestId("add-course-dates")).toContainText("(52 weeks)");
  await expect(page.getByTestId("add-course-fee")).toContainText("$500.00, due when");
  await expect(page.getByTestId("add-course-commission")).toContainText(`E2E mc6 A ${tag}`);
  await expect(page.getByTestId("add-course-warnings")).toContainText("Entry requirement");
  await expect(summary).toContainText("No email is sent.");
  await mc6Shot(page, "mc6-add-course-summary", summary);
  await page.getByTestId("add-course-save").click();
  await expect(page.getByTestId("course-added")).toContainText("Added by", { timeout: 30_000 });
  await expect(page.getByTestId("course-waiting")).toContainText(`ZZ Cert III ${tag}`);
  await mc6Shot(page, "mc6-waiting-course", page.getByTestId("course-waiting"));
  const later = sql(`select id from public.intake_enrolments where student_id = '${student}' and course_id = 'course-mc6b-${tag}'`).split("\n")[0];
  expect(sql(`select status || '|' || (application_id is null)::text || '|' || agency_id from public.intake_enrolments where id = '${later}'`)).toBe(`tentative|true|${agencyA}`);
  expect(sql(`select state from public.qualification_later_fees where enrolment_id = '${later}'`)).toBe("waiting_offer");
  expect(sql(`select (select count(*) from public.notification_deliveries) || '|' || (select count(*) from public.enrollment_applications where student_id = '${student}')`)).toBe(before);

  // 2. Agency A uploads its own file on its own course; agency B uploads on the first course; neither sees the other's
  for (const [who, label, title] of [[agentA, "a", `ZZ A visa ${tag}`], [agentB, "b", `ZZ B letter ${tag}`]] as const) {
    const p = await (await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })).newPage();
    await signInThroughTheForm(p, who.email);
    await expect(p).toHaveURL(/\/agency/, { timeout: 60_000 });
    await p.goto("/agency/courses");
    await expect(p.getByTestId("agency-course-row")).toHaveCount(1, { timeout: 60_000 });
    await p.getByTestId("agency-course-row").click();
    const drawer = p.getByTestId("agency-course-drawer");
    await drawer.getByTestId("agency-course-upload-title").fill(title);
    await drawer.getByTestId("agency-course-upload-file").setInputFiles({ name: `zz-${label}.pdf`, mimeType: "application/pdf", buffer: PDF });
    await drawer.getByTestId("agency-course-upload-save").click();
    await expect(drawer).toContainText(title, { timeout: 30_000 });
    await expect(drawer).not.toContainText(label === "a" ? `ZZ B letter ${tag}` : `ZZ A visa ${tag}`);
    await mc6Shot(p, `mc6-agency-${label}-own-file`, drawer.getByTestId("agency-course-upload"));
    await p.context().close();
  }
  expect(sql(`select string_agg(d.title || '>' || (d.uploaded_agency_id = e.agency_id)::text, ',' order by d.title) from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id where e.student_id = '${student}' and d.uploaded_agency_id is not null`))
    .toBe(`ZZ A visa ${tag}>true,ZZ B letter ${tag}>true`);

  // 3. The Admin cancels the course added by mistake (Tentative, nothing paid)
  await page.getByTestId("course-added-cancel").click();
  await page.getByTestId("course-added-reason").fill("Added to the wrong student");
  await mc6Shot(page, "mc6-cancel-added-course");
  await page.getByTestId("course-added-cancel-save").click();
  await expect.poll(() => sql(`select (archived_at is not null)::text from public.intake_enrolments where id = '${later}'`), { timeout: 30_000 }).toBe("true");
  expect(sql(`select state from public.qualification_later_fees where enrolment_id = '${later}'`)).toBe("cancelled");
});

// MULTI-COURSE MC-7 (owner 2026-12-23): several courses in the enrolment form ("Add another course to this application", study order by AQF
// level, each with its own intake, gaps, Pay now / Later), and the package offer letter (one letter and one signature, a row and a fee box per
// course, the application fee and deposit with the first course only, later material fees Scheduled after signing). Example amounts:
// Certificate III 13,000 + Certificate IV 9,500 + Graduate Diploma 7,000 = 29,500; 1,000 paid now. Made-up students only (example.test).
const mc7Courses = (tag: string, from: "dates" | "today") => {
  const list = [{ id: `m7a-${tag}`, code: `M7A${tag}`, name: "Certificate III in Package Testing", level: "Certificate III", tuition: 12000, material: 750, start: "2027-02-01", end: "2027-12-17", days: [20, 300] },
    { id: `m7b-${tag}`, code: `M7B${tag}`, name: "Certificate IV in Package Testing", level: "Certificate IV", tuition: 9000, material: 500, start: "2028-02-21", end: "2028-12-15", days: [410, 760] },
    { id: `m7c-${tag}`, code: `M7C${tag}`, name: "Graduate Diploma of Package Testing", level: "Graduate Diploma", tuition: 6000, material: 1000, start: "2029-03-12", end: "2029-12-14", days: [800, 1090] }];
  return list.map((c) => {
    sql(`insert into public.cms_courses(id, slug, code, name, cricos, duration, mode, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
      values ('${c.id}', '${c.id}', '${c.code}', '${c.name}', '0${tag}M', '52 Weeks', 'Face-to-Face', 'Published', '0803', '511111', '${c.level}')`);
    staffCourse(c.id);
    // Lab fixture: the course row without its AVETMISS import is saved as Draft; the form lists Published courses only.
    if (from === "today") sql(`set session_replication_role = replica; update public.cms_courses set status = 'Published' where id = '${c.id}'; set session_replication_role = origin;`);
    const dates = from === "dates" ? `'${c.start}', '${c.end}'` : `current_date + ${c.days[0]}, current_date + ${c.days[1]}`;
    const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label, study_load, is_active) values ('${c.id}', ${dates}, '${c.code} intake', 'coe', true) returning id`).split("\n")[0];
    sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee, deposit, orientation, hours_per_week, campus)
      values ('${c.id}', null, ${c.tuition}, 250, ${c.material}, 3000, 'The Monday before the start, 9:30 am', '20', 'Level 8, 310 King Street, Melbourne VIC 3000')`);
    return { ...c, intake, label: `${c.code} - ${c.name}` };
  });
};

test("MC-7: the enrolment form: one course as before; Add another course to this application (study order, own intakes, gaps, Pay now / Later)", async ({ page }) => {
  test.setTimeout(420_000);
  const tag = String(Date.now()).slice(-6);
  const list = mc7Courses(tag, "today");
  const student = person(`mc7-form-${tag}`);
  await page.goto("/login?mode=enroll&as=student");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByTestId("enrol-first-name").fill("Pax");
  await page.getByTestId("enrol-last-name").fill("Kage");
  await page.getByPlaceholder("you@example.com").fill(student.email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create student account" }).click();
  const alone = page.getByRole("button", { name: /I am applying by myself/ });
  await expect(alone.or(page.locator("#wizard-title"))).toBeVisible();
  if (await alone.isVisible()) await alone.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const applicationId = sql(`select a.id from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where lower(s.email) = lower('${student.email}') order by a.created_at desc limit 1`);
  const docs: Array<[string, Record<string, string>]> = [["Passport", { first_name: "PAX", last_name: "KAGE", dob: "1999-04-05", passport_number: "PM7123456", passport_expiry: "2034-01-01", nationality: "India" }],
    ["Visa", { visa_subclass: "500", visa_grant_number: "0012345678907", visa_stay_until: "2034-01-01" }], ["English Test", { english_type: "IELTS Academic", english_score: "7.0" }],
    ["Academic", { academic_institution: "Example University", academic_qualification: "Bachelor of Science" }]];
  for (const [category, read] of docs) {
    const path = `${applicationId}/${category.replace(/\s/g, "-").toLowerCase()}.pdf`;
    sql(`insert into storage.objects(bucket_id, name) values ('enrollment-documents', '${path}') on conflict do nothing;
      select public.record_passport_matched_document('enrollment-documents', '${path}', '${category}', (public.current_upload_passport('enrollment-documents', '${applicationId}'::uuid)->>'id')::uuid);
      insert into public.enrollment_application_documents(application_id, category, storage_path, filename) values ('${applicationId}', '${category}', '${path}', '${category}.pdf');`);
    markStudentDocumentRead(applicationId, category, read);
  }
  await page.reload();
  const resume = page.getByRole("button", { name: /Continue my application|Resume|Open the wizard|Continue/ }).first();
  if (!(await page.locator("#wizard-title").isVisible()) && await resume.isVisible()) await resume.click();
  await expect(page.locator("#wizard-title")).toBeVisible();
  const wizard = page.getByRole("dialog");
  const residency = wizard.getByRole("group", { name: /Australian permanent resident/ });
  await expect(wizard.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 30_000 });
  // DOCS-ONE-PAGE (owner 2026-12-25): every document is on one page; the temporary student visa answers the residency question.
  await expect(wizard.getByTestId("bulk-documents")).toContainText("Every required document is uploaded.");
  await expect(wizard.getByText(/Visa subclass 500 uploaded: not a permanent visa/)).toBeVisible();
  await expect(residency).toHaveCount(0);
  // BULK-CONTACT (owner 2026-12-18): that page asks what a passport cannot give; Next names each missing answer and stays there.
  const contact = wizard.getByTestId("bulk-contact");
  const answers = wizard.getByRole("heading", { name: "Personal details", level: 3 });
  await wizard.getByRole("button", { name: "Next" }).click();
  for (const missing of ["Enter the student's email.", "Enter the student's mobile (or phone) number.", "Choose the country of birth."]) await expect(contact.getByText(missing)).toBeVisible();
  await expect(answers).toHaveCount(0);
  await contact.locator("#bulk-email").fill(student.email);
  await contact.locator("#bulk-mobile").fill("+61400000000");
  await contact.getByRole("combobox", { name: /Country of birth/ }).fill("India");
  await contact.getByRole("option", { name: "India", exact: true }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  // The passport read here has no gender or place of birth, so Personal details still opens; the three answers are saved on the student.
  await expect(answers).toBeVisible({ timeout: 30_000 });
  expect(sql(`select s.email || '|' || coalesce(s.details->>'mobile', '-') || '|' || coalesce(s.details->>'birth_country', '-') from public.enrollment_students s
    join public.enrollment_applications a on a.student_id = s.id where a.id = '${applicationId}'`), "email, mobile and country of birth are saved").toBe(`${student.email}|+61400000000|India`);
  // The answer screens before the course are not what this test is about: the stepper opens the Course screen.
  await wizard.getByRole("button", { name: "Course", exact: true }).click();
  await expect(wizard.locator("#wizard-course")).toBeVisible({ timeout: 30_000 });

  // One course: the course and its Intake, as before; the only new thing is the "Add another course to this application" link.
  await choose(wizard.locator("#wizard-course"), list[0].label);
  const pickIntake = async (scope: import("@playwright/test").Locator) => { const radio = scope.getByTestId("intake-start-option").first().locator("input"); await expect(async () => { await radio.click({ force: true }); await expect(radio).toBeChecked({ timeout: 2_000 }); }).toPass({ timeout: 30_000 }); };
  await pickIntake(wizard.locator("#wizard-course").locator("xpath=ancestor::div[contains(@class,'grid')][1]").locator("> div").nth(1));
  await expect(wizard.getByTestId("wizard-package")).toHaveCount(0);
  await expect(wizard.getByTestId("wizard-add-course")).toHaveText(/Add another course to this application/);
  await expect(wizard.getByText(/start date/i)).toHaveCount(0);
  await mc6Shot(page, "mc7-form-one-course", wizard.locator("#wizard-course"));

  // A Graduate Diploma, then a Certificate IV: each goes into study order by AQF level (the Certificate IV before the Graduate Diploma).
  await wizard.getByTestId("wizard-add-course").click();
  await choose(wizard.locator("#wizard-package-course-2"), list[2].label);
  // COURSE-END-DATE: the starts come from the calendar in the 12 months after the course before it ends; there is none that early.
  await expect(wizard.getByTestId("wizard-package-intake-2-none")).toContainText(`${list[2].code} has no start after`, { timeout: 20_000 });
  await wizard.getByTestId("wizard-add-course").click();
  await choose(wizard.locator("#wizard-package-course-3"), list[1].label);
  await expect(wizard.locator("#wizard-package-course-2")).toHaveValue(list[1].label, { timeout: 15_000 });
  await expect(wizard.locator("#wizard-package-course-3")).toHaveValue(list[2].label);
  // the first start at least 14 days after is chosen by itself, for the second course and then the third
  for (const n of [2, 3]) await expect(wizard.getByTestId(`wizard-package-intake-${n}`)).not.toHaveValue("", { timeout: 30_000 });
  await expect(wizard.getByTestId("wizard-package-dates-1")).toContainText("(52 weeks)");
  await expect(wizard.getByTestId("wizard-package-dates-3")).toContainText("(52 weeks)");
  const pay = wizard.getByTestId("wizard-package-pay");
  await expect(pay).toContainText("Pay now: $1,000.00", { timeout: 15_000 });
  await expect(pay).toContainText(`${list[1].code}: material fee $500.00. Due when ${list[0].code} is completed or when ${list[1].code} starts, whichever is later.`);
  await expect(pay).toContainText(`${list[2].code}: material fee $1,000.00`);
  await expect(pay).toContainText("All courses together: $29,500.00.");
  await expect(wizard.getByTestId("wizard-package-info-2")).toContainText(/Gap: (1[4-9]|2\d) days after the course before ends\./);
  await expect(wizard.getByTestId("wizard-package-blocks")).toHaveCount(0);
  await expect(wizard.getByTestId("wizard-add-course"), "at most three courses").toHaveCount(0);
  await mc6Shot(page, "mc7-form-three-courses", wizard.getByTestId("wizard-package"));
  await mc6Shot(page, "mc7-form-pay-now-later", pay);

  // Reordered by hand: the Graduate Diploma before the Certificate IV overlaps nothing but is a lower AQF level after it -> a warning; back again.
  await wizard.getByTestId("wizard-package-up-3").click();
  await expect(wizard.getByTestId("wizard-package-blocks")).toContainText(list[2].code);
  await expect(wizard.getByTestId("wizard-package-intake-2-none")).toContainText(`${list[2].code} has no start after`, { timeout: 20_000 });
  await expect(wizard.getByTestId("wizard-package-warnings")).toContainText(`${list[1].code} is a lower AQF level than ${list[2].code} before it.`);
  await mc6Shot(page, "mc7-form-blocked-order", wizard.getByTestId("wizard-package"));
  await wizard.getByTestId("wizard-package-down-2").click();
  await expect(wizard.getByTestId("wizard-package-intake-3")).not.toHaveValue("", { timeout: 30_000 });
  await expect(wizard.getByTestId("wizard-package-blocks")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await wizard.getByTestId("wizard-package").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "fits a phone").toBe(true);
  await mc6Shot(page, "ced-form-three-courses-phone", wizard.getByTestId("wizard-package"));
  await page.setViewportSize({ width: 1280, height: 900 });

  // Next saves the three courses in study order, each with its own intake.
  await wizard.getByTestId("wizard-next").click();
  await expect(wizard.getByRole("heading", { name: "Study details", level: 3 })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => sql(`select string_agg(course_id || ':' || sort_order || ':' || (intake_id = (select i.id from public.course_intakes i where i.course_id = x.course_id))::text, ',' order by sort_order)
    from public.enrollment_application_courses x where application_id = '${applicationId}'`)).toBe(`${list[0].id}:1:true,${list[1].id}:2:true,${list[2].id}:3:true`);
  expect(sql(`select count(*) from public.notification_deliveries where recipient_email ilike '%${tag}%'`), "no email").toBe("0");
});

test("MC-7: the package offer letter (3 courses): one letter and one signature, 29,500 in total, 1,000 now; later material fees Scheduled after signing", async ({ page, browser }) => {
  test.setTimeout(420_000);
  activateNotifications();
  const admin = await createAdmin("mc7-letter");
  const standard = seedSlitLetter();
  const agency = wfAgency("mc7 letter");
  const tag = String(Date.now()).slice(-6);
  const list = mc7Courses(tag, "dates");
  const values = { title: "Ms", first_name: "Paige", last_name: "Kidge", dob: "2000-01-31", nationality: "India", passport_number: "P7777777", mobile: "+61400000000", gender: "Female",
    au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
  const email = `paige.${tag}@example.test`;
  const id = wfApplication(agency, "submitted", `Paige ${tag}`, { student_email: email, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true);
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, sort_order) values
      ${list.map((c, n) => `('${id}', '${c.id}', '${c.code}', '${c.name}', '${c.intake}', ${n + 1})`).join(", ")}; commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement"); void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).not.toHaveAttribute("data-pages", "0", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-missing")).toHaveCount(0);
  await expect(drawer.getByTestId("offer-later-fee")).toHaveCount(2);
  await drawer.getByTestId("offer-orientation").fill(orientationDay());
  await drawer.getByLabel(/Note to issue anyway/).fill("Package offer checked");
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-deposit-line")).toContainText("$1,000.00");
  await mc6Shot(page, "mc7-letter-drawer", drawer.getByTestId("offer-initial-fees"));
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  const bytes = letterBytes(id);
  if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-package-letter-3-courses.pdf`, bytes);
  const pages = await pdfPages(bytes);
  const all = pages.join(" ");
  const flat = all.replace(/\s+/g, "");
  for (const c of list) expect(all, `${c.code} in the course table and its fee box`).toMatch(new RegExp(`${c.code}[^]*${c.code}`));
  expect(all, "the first course: tuition + application + material").toContain("AUD$13,000.00");
  expect(all, "the Certificate IV: tuition + material").toContain("AUD$9,500.00");
  expect(all, "the Graduate Diploma: tuition + material").toContain("AUD$7,000.00");
  expect(flat, "the package total").toContain("AUD$29,500.00");
  expect(flat.split("Notcharged(paidwiththefirstcourse)").length - 1, "no application fee on the later courses").toBe(2);
  expect(flat, "each later course's material fee says when it is due").toContain("whenthiscoursestarts,whicheverislater");
  expect(all.split("Initial Deposit").length - 1, "the deposit is shown once").toBe(1);
  expect(all, "first commencement and last expected end").toContain("01/02/2027");
  expect(all, "COURSE-END-DATE: the last course's start plus its 52 weeks").toContain("11/03/2030");
  expect(sql(`select payment_amount_cents from public.enrollment_offer_letters where application_id = '${id}'`), "the pay link takes the first course's 1,000 only").toBe("100000");

  // One signature for the three courses: the student opens the link on a computer and a phone, reads every page, signs once.
  await mc7SignFromLink(browser, id, "mc7-sign-3-courses", "100000");
  const signed = await pdfPages(letterBytes(id, "signed_content"));
  if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-package-letter-3-courses-signed.pdf`, letterBytes(id, "signed_content"));
  expect(signed.length, "the signed letter has every page").toBe(pages.length);
  for (const c of list) expect(signed.join(" "), `${c.code} in the signed letter`).toContain(c.code);
  expect(signed.find((p) => /Student Signature/.test(p)) ?? "", "the signature block carries the student's name").toContain(mc7SignerName(id));
  expect(sql(`select count(*) from hr.sign_fields f join public.enrollment_offer_letters l on l.signing_request_id = f.request_id where l.application_id = '${id}' and f.type = 'signature'`), "one signature").toBe("1");
  await expect.poll(() => sql(`select coalesce(string_agg(v.total_cents::text, ','), '') from public.student_invoices v where v.application_id = '${id}' and v.initial_fee`), { timeout: 30_000 }).toBe("100000");

  // The CoE as today: the first course is placed as one course is today; the later ones are Tentative and wait; their material fees Scheduled.
  const student = await mc7IssueCoe(page, admin.id, id, tag);
  const rows = sql(`select string_agg(c.code || ':' || e.status || ':' || (e.coe_number is not null)::text, ',' order by e.course_start_date) from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id where e.application_id = '${id}' and e.archived_at is null`);
  expect(rows, "one Qualification per course; only the first has the CoE number").toBe(`${list[0].code}:tentative:true,${list[1].code}:tentative:false,${list[2].code}:tentative:false`);
  const first = sql(`select id from public.intake_enrolments where application_id = '${id}' and course_id = '${list[0].id}'`);
  const later = list.slice(1).map((c) => sql(`select id from public.intake_enrolments where application_id = '${id}' and course_id = '${c.id}'`));
  expect(sql(`select skyline_private.mc7_plain('${later[0]}')`)).toMatch(new RegExp(`^Waiting: starts after ${list[0].name} is finished`));
  expect(sql(`select skyline_private.mc7_plain('${later[1]}')`)).toMatch(new RegExp(`^Waiting: starts after ${list[1].name} is finished`));
  expect(sql(`select count(*) from public.qualification_later_fees where enrolment_id = '${first}'`), "the first course has no later fee").toBe("0");
  expect(sql(`select string_agg(c.code || ':' || l.state || ':' || l.amount_cents || ':' || (l.invoice_id is null)::text, ',' order by c.code) from public.qualification_later_fees l join public.cms_courses c on c.id = l.course_id join public.intake_enrolments e on e.id = l.enrolment_id where e.application_id = '${id}'`))
    .toBe(`${list[1].code}:scheduled:50000:true,${list[2].code}:scheduled:100000:true`);
  expect(sql(`select count(*) from public.student_invoices where student_id = '${student}'`), "no invoice for a later course: only the initial fees").toBe("1");
  expect(sql(`select count(*) from public.initial_fee_links where application_id = '${id}'`), "one pay link").toBe("1");
  expect(sql(`select coalesce(string_agg(distinct event, ','), '') from public.notification_deliveries where application_id = '${id}' and (event ilike '%later%' or event ilike '%material%' or event ilike '%remind%')`), "no email or reminder for a later fee").toBe("");
  // Locked after signing: a change of the courses needs a new letter or a signed change.
  expect(sql(`create function pg_temp.mc7_try() returns text language plpgsql as $$ begin perform skyline_private.mc7_signed_lock('${id}', '[${[1, 0, 2].map((n) => `{"courseId":"${list[n].id}","intakeId":"${list[n].intake}"}`).join(",")}]'::jsonb); return 'allowed'; exception when others then return sqlerrm; end $$; select pg_temp.mc7_try();`).split("\n").pop())
    .toContain("a change needs a new letter or a signed change");

  // The student leaves the package before the later courses start: the first course is cancelled on its page with "The student leaves the package".
  await page.goto(`/admin/students/${student}?enrolment=${first}`);
  await expect(page.getByTestId("qualification-detail")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /More actions/ }).click();
  await page.getByRole("menuitem", { name: "Cancel", exact: true }).or(page.getByRole("button", { name: "Cancel", exact: true })).first().click();
  const leave = page.getByTestId("qualification-leave-package");
  await expect(leave).toContainText(`${list[1].code}, ${list[2].code}`, { timeout: 30_000 });
  const reasons = page.getByTestId("qualification-change-reason");
  if (await reasons.count()) await choose(reasons, { index: 1 });
  await leave.locator("input[type=checkbox]").check();
  const ack = page.getByTestId("qualification-missed-ack");
  if (await ack.count()) await ack.check();
  await mc6Shot(page, "mc7-leave-package", leave);
  await expect(page.getByTestId("qualification-change-save")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("qualification-change-save").click();
  await expect.poll(() => sql(`select string_agg(c.code || ':' || e.status, ',' order by e.course_start_date) from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id where e.application_id = '${id}'`), { timeout: 30_000 })
    .toBe(`${list[0].code}:withdrawn,${list[1].code}:withdrawn,${list[2].code}:withdrawn`);
  expect(sql(`select string_agg(c.code || ':' || l.state, ',' order by c.code) from public.qualification_later_fees l join public.cms_courses c on c.id = l.course_id join public.intake_enrolments e on e.id = l.enrolment_id where e.application_id = '${id}'`), "their scheduled fees removed")
    .toBe(`${list[1].code}:cancelled,${list[2].code}:cancelled`);
  expect(sql(`select count(*) from public.student_invoices where student_id = '${student}'`), "nothing invoiced for them").toBe("1");
  const refund = sql(`select (public.finance_refund_breakdown(null, '${first}', null) - 'calculatedAt')::text`);
  console.log(`MC7-REFUND-FIRST ${refund}`);
  if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-leave-package-refund.json`, refund);
  for (const e of later) console.log(`MC7-REFUND-LATER ${sql(`select (public.finance_refund_breakdown(null, '${e}', null) - 'calculatedAt')::text`)}`);
  const r = JSON.parse(refund) as Record<string, unknown>;
  expect([r.stage, r.paidCents, r.keptCents, r.suggestedCents], "the first course: today's rule before induction: 1,000 paid, the 250 enrolment fee kept, 750 refunded").toEqual(["before_induction", 100000, 25000, 75000]);
  for (const e of later) expect(sql(`select (j->>'stage') || ':' || (j->>'paidCents') || ':' || (j->>'suggestedCents') from (select public.finance_refund_breakdown(null, '${e}', null) j) z`), "a later course not started: nothing paid, nothing to refund").toBe("before_course_start:0:0");
});

const mc7SignerName = (id: string) => sql(`select c.name from hr.sign_recipients c join public.enrollment_offer_letters l on l.signing_request_id = c.request_id where l.application_id = '${id}' order by l.issued_at desc limit 1`);

/** The lab sends no email: the student's signing link is minted by the lab database's own link function (notification_delivery_offer_signing,
 *  the step email-sender runs before it sends); the delivery is then marked suppressed, so nothing is sent. */
async function mc7OfferLink(id: string, bytes: Uint8Array, pageCount: number): Promise<string> {
  await expect.poll(() => sql(`select (sign_layout is not null)::text from public.enrollment_offer_letters where application_id = '${id}' order by issued_at desc limit 1`), { timeout: 60_000 }).toBe("true");
  let delivery = "";
  await expect.poll(() => (delivery = sql(`select id from public.notification_deliveries where application_id = '${id}' and event = 'offer_letter_issued' and signing order by created_at limit 1`)), { timeout: 30_000 }).toMatch(/^[0-9a-f-]{36}$/);
  const lease = () => sql(`update public.notification_deliveries set state = 'sending', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '5 minutes' where id = '${delivery}' returning lease_token`).split("\n")[0];
  const call = (stored: boolean) => JSON.parse(sql(`select public.notification_delivery_offer_signing('${delivery}', '${lease()}', ${pageCount}, ${stored}, 'http://127.0.0.1:${E2E_PORT}')::text`) || "null") as Record<string, string> | null;
  let link = call(false);
  if (link?.needs_original) {
    const put = await fetch(`${E2E_API_URL}/storage/v1/object/signing-documents/${link.path}`, { method: "POST", headers: { Authorization: `Bearer ${E2E_SERVICE_KEY}`, apikey: E2E_SERVICE_KEY, "Content-Type": "application/pdf", "x-upsert": "true" }, body: Buffer.from(bytes) });
    expect(put.status, await put.clone().text()).toBeLessThan(300);
    link = call(true);
  }
  sql(`update public.notification_deliveries set state = 'suppressed', state_reason = 'lab test: link minted, not sent', lease_token = null where id = '${delivery}'`);
  expect(link?.token ?? "", "a personal link").toMatch(/^[a-f0-9]{64}$/);
  return link!.token;
}

/** The student opens the link on a computer and on a phone, reads every page, signs once (on the phone); the pay step asks for `nowCents` only. */
async function mc7SignFromLink(browser: import("@playwright/test").Browser, id: string, name: string, nowCents: string) {
  // fresh copies: pdf.js takes over (detaches) the bytes it reads
  const pageCount = (await pdfPages(letterBytes(id))).length;
  const token = await mc7OfferLink(id, letterBytes(id), pageCount);
  const dir = process.env.E2E_SHOTS_DIR;
  const devices = [["desktop", { viewport: { width: 1440, height: 1000 } }], ["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]] as const;
  const opened: import("@playwright/test").Page[] = [];
  for (const [label, options] of devices) {
    const context = await browser.newContext({ ...options, baseURL: `http://127.0.0.1:${E2E_PORT}` });
    // Lab only: the lab's functions sign file addresses with the Docker-internal host (kong:8000); the browser reaches the same API on the lab port.
    await context.route("http://kong:8000/**", (route) => route.continue({ url: route.request().url().replace("http://kong:8000", E2E_API_URL) }));
    const visitor = await context.newPage();
    await visitor.goto(`/sign#t=${token}`);
    await expect(visitor.getByTestId("offer-summary")).toBeVisible({ timeout: 60_000 });
    await expect(visitor.getByTestId("page-count")).toHaveText(`${pageCount} pages`, { timeout: 60_000 });
    for (let n = 1; n <= pageCount; n++) {
      const sheet = visitor.locator(`[data-pdf-page="${n}"]`);
      await sheet.scrollIntoViewIfNeeded();
      await expect(sheet.locator("canvas"), `page ${n} drawn on the ${label}`).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => sheet.locator("canvas").evaluate((c: HTMLCanvasElement) => { if (!c.width) return false; const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 64) if (d[i] < 200) return true; return false; }), { timeout: 30_000 }).toBe(true);
      if (dir && (n === 1 || n === pageCount)) await visitor.screenshot({ path: `${dir}/${name}-${label}-page-${n}.png` });
    }
    opened.push(visitor);
  }
  const [desktop, phone] = opened;
  await phone.getByTestId("consent").check();
  // on a phone the one next action sits in the bottom bar
  await phone.getByTestId("bottom-bar").getByRole("button", { name: "Sign and accept" }).click();
  await expect(phone.getByTestId("offer-signed")).toBeVisible({ timeout: 60_000 });
  const step = phone.getByTestId("pay-step");
  await expect(step).toBeVisible({ timeout: 30_000 });
  await expect(step.getByTestId("pay-step-now")).toHaveText(`$${(Number(nowCents) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 })}`);
  await expect(step.getByTestId("pay-step-after"), "nothing else to pay now").toHaveCount(0);
  if (dir) await phone.screenshot({ path: `${dir}/${name}-phone-pay-step.png`, fullPage: false });
  await desktop.reload();
  await expect(desktop.getByTestId("pay-step-now")).toHaveText(`$${(Number(nowCents) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 })}`, { timeout: 60_000 });
  if (dir) await desktop.screenshot({ path: `${dir}/${name}-desktop-pay-step.png` });
  expect(sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_accepted");
  expect(sql(`select accepted_via from public.enrollment_offer_letters where application_id = '${id}' order by issued_at desc limit 1`)).toBe("signing");
  for (const p of opened) await p.context().close();
}

/** Today's CoE step: the initial fees received (recorded by an Admin), the registration verified, then Issue CoE / VoE on the application. */
async function mc7IssueCoe(page: import("@playwright/test").Page, adminAuth: string, id: string, tag: string): Promise<string> {
  const student = sql(`select student_id from public.enrollment_applications where id = '${id}'`);
  sql(`set session_replication_role = replica;
    update public.enrollment_students set sex_code = 'F', birth_country_code = '7103', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12',
      school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N', residency_status = 'international', is_test = true /* a made-up student: no USI needed */ where id = '${student}';
    set session_replication_role = origin;`);
  sql(`begin; select set_config('request.jwt.claims', json_build_object('sub', '${adminAuth}', 'role', 'authenticated', 'aal', 'aal2')::text, true); select set_config('request.jwt.claim.sub', '${adminAuth}', true); set local role authenticated;
    select public.initial_fees_admin('${id}', 'record_received', jsonb_build_object('amountCents', (select sum(balance_cents) from public.student_invoices where application_id = '${id}' and initial_fee), 'method', 'bank_transfer', 'reference', 'BT-MC7-${tag}', 'receivedOn', public.course_intake_today()::text)) is not null; commit;`);
  expect(sql(`select (public.initial_fee_gate('${id}')->>'ok')`), "the initial fees are received").toBe("true");
  sql(`insert into public.enrollment_registrations(application_id, state, coe_number, created_by, lodged_at, lodged_by, verified_at, verified_by) values ('${id}', 'verified', 'COE${tag}', '${adminAuth}', now(), '${adminAuth}', now(), '${adminAuth}')`);
  await page.goto(`/admin/applications/${id}`);
  await page.getByTestId("status-select").first().click();
  await page.getByTestId("take-action-menu").getByRole("menuitem", { name: /CoE/ }).first().click();
  const coe = page.getByTestId("coe-drawer");
  await coe.getByTestId("coe-number").fill(`COE${tag}`);
  await coe.locator("#coe-upload").setInputFiles({ name: "CoE.pdf", mimeType: "application/pdf", buffer: PDF });
  await expect(coe.getByTestId("coe-missing")).toHaveCount(0);
  // COURSE-END-DATE: the dates to give PRISMS, one line per course
  await expect(coe.getByTestId("coe-course-dates")).toContainText("01/02/2027 to 31/01/2028 (52 weeks)");
  // COMPLIANCE-RULES: the Move to CoE rule on Warn is ticked through
  const goOn = coe.getByRole("checkbox", { name: /Go on anyway/ });
  if (await goOn.count()) await goOn.check();
  await coe.getByTestId("coe-confirm").click();
  await page.getByTestId("enrol-mailbox-close").click({ timeout: 60_000 });
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`), { timeout: 30_000 }).toBe("awaiting_induction");
  return student;
}

test("MC-7: a one-course offer letter is unchanged (before / after copies)", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("mc7-one");
  const standard = seedSlitLetter();
  const agency = wfAgency("mc7 one");
  // The same made-up student and course on every run, so the before and after letters can be compared.
  const c = { id: "m7one-course", code: "M7ONE01", name: "Certificate III in One Course Testing" };
  sql(`insert into public.cms_courses(id, slug, code, name, cricos, duration, mode, status, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
    values ('${c.id}', '${c.id}', '${c.code}', '${c.name}', '012345A', '52 Weeks', 'Face-to-Face', 'Published', '0803', '511111', 'Certificate III') on conflict (id) do nothing`);
  staffCourse(c.id);
  const intake = sql(`with old as (select id from public.course_intakes where course_id = '${c.id}' and start_date = '2027-02-01' limit 1), ins as (insert into public.course_intakes(course_id, start_date, end_date, label) select '${c.id}', '2027-02-01', '2027-12-17', '2027-02' where not exists (select 1 from old) returning id) select id from old union all select id from ins`).split("\n")[0];
  sql(`insert into public.course_fee_setups(course_id, intake_id, tuition_fee, enrolment_fee, material_fee, deposit, orientation, hours_per_week, campus)
    select '${c.id}', null, 12000, 250, 750, 3000, 'The Monday before the start, 9:30 am', '20', 'Level 8, 310 King Street, Melbourne VIC 3000' where not exists (select 1 from public.course_fee_setups where course_id = '${c.id}')`);
  const values = { title: "Mr", first_name: "Solo", last_name: "Course", dob: "2000-01-31", nationality: "India", passport_number: "P1234567", mobile: "+61400000000", gender: "Male",
    au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
  const id = wfApplication(agency, "submitted", "Solo Course", { student_email: `solo.${Date.now()}@example.test`, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true);
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('${id}', '${c.id}', '${c.code}', '${c.name}', '${intake}'); commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement"); void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).not.toHaveAttribute("data-pages", "0", { timeout: 30_000 });
  await drawer.getByTestId("offer-orientation").fill("2027-01-25");
  await drawer.getByLabel(/Note to issue anyway/).fill("One course checked");
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-later-fee")).toHaveCount(0);
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  const bytes = letterBytes(id);
  const label = process.env.E2E_MC7_LABEL ?? "after";
  const fs = await import("node:fs");
  if (process.env.E2E_SHOTS_DIR) {
    fs.writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-one-course-letter-${label}.pdf`, bytes);
    fs.writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-one-course-letter-${label}.txt`, (await pdfPages(bytes)).join("\n\f\n"));
    fs.writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-one-course-values-${label}.json`, sql(`select jsonb_pretty(variable_values) from public.enrollment_offer_letters where application_id = '${id}'`));
  }
  expect(sql(`select payment_amount_cents from public.enrollment_offer_letters where application_id = '${id}'`)).toBe("100000");
});

// COURSE-END-DATE (owner 2026-12-24): two courses, each with its own start and its end from its own weeks (66 and 36, next Monday).
test("COURSE-END-DATE: a two-course offer letter shows each course's start, end and weeks", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("ced-two");
  seedSlitLetter();
  const agency = wfAgency("ced two");
  const tag = String(Date.now()).slice(-6);
  const list = mc7Courses(tag, "dates").slice(0, 2);
  sql(`update public.cms_courses set cricos_duration_weeks = 66 where id = '${list[0].id}'; update public.cms_courses set cricos_duration_weeks = 36 where id = '${list[1].id}';
    update public.course_intakes set start_date = '2028-05-29', end_date = '2029-03-30' where id = '${list[1].intake}'`);
  const values = { title: "Ms", first_name: "Tuva", last_name: "Duo", dob: "2000-01-31", nationality: "India", passport_number: "P3333333", mobile: "+61400000000", gender: "Female",
    au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
  const id = wfApplication(agency, "submitted", `Tuva ${tag}`, { student_email: `tuva.${tag}@example.test`, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true);
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, sort_order) values
      ${list.map((c, n) => `('${id}', '${c.id}', '${c.code}', '${c.name}', '${c.intake}', ${n + 1})`).join(", ")}; commit;`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-letter-preview")).not.toHaveAttribute("data-pages", "0", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-course-dates")).toHaveText(["01/02/2027 to 08/05/2028 (66 weeks)", "29/05/2028 to 05/02/2029 (36 weeks)"]);
  await drawer.getByTestId("offer-orientation").fill(orientationDay());
  await drawer.getByLabel(/Note to issue anyway/).fill("Two courses checked");
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  const bytes = letterBytes(id);
  if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/ced-two-course-letter.pdf`, bytes);
  const all = (await pdfPages(bytes)).join(" ");
  for (const text of ["01/02/2027 to 08/05/2028", "29/05/2028 to 05/02/2029", "66 weeks", "36 weeks"]) expect(all).toContain(text);
});

test("MC-7: a one-course letter is signed from the link as today (desktop and phone), then the CoE makes one Qualification", async ({ page, browser }) => {
  test.setTimeout(420_000);
  activateNotifications();
  const admin = await createAdmin("mc7-one-sign");
  const standard = seedSlitLetter();
  const agency = wfAgency("mc7 one sign");
  const tag = String(Date.now()).slice(-6);
  const [c] = mc7Courses(tag, "dates");
  const values = { title: "Mr", first_name: "Uno", last_name: "Signer", dob: "2000-01-31", nationality: "India", passport_number: "P2222222", mobile: "+61400000000", gender: "Male",
    au_street: "1 Example St", au_suburb: "Melbourne", au_state: "VIC", au_zip: "3000", birth_country: "India", ec_name: "Em Contact", ec_phone: "+61411111111" };
  const id = wfApplication(agency, "submitted", `Uno ${tag}`, { student_email: `uno.${tag}@example.test`, data: JSON.stringify({ values }) });
  sql(`begin; select set_config('portal.draft_command', '${id}', true);
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('${id}', '${c.id}', '${c.code}', '${c.name}', '${c.intake}'); commit;`);
  expect(sql(`select coalesce(sort_order::text, 'none') from public.enrollment_application_courses where application_id = '${id}'`), "one course: no study order stored").toBe("none");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await openIssueOffer(page, id);
  const drawer = page.getByTestId("offer-letter-drawer");
  await expect(drawer.getByTestId("offer-template-locked")).toContainText("SLIT Letter of Offer and Written Agreement"); void standard;
  await expect(drawer.getByTestId("offer-letter-preview")).not.toHaveAttribute("data-pages", "0", { timeout: 30_000 });
  await drawer.getByTestId("offer-orientation").fill(orientationDay());
  await drawer.getByLabel(/Note to issue anyway/).fill("One course checked");
  await expect(drawer.getByTestId("offer-letter-preview")).toHaveAttribute("data-missing", "", { timeout: 30_000 });
  await expect(drawer.getByTestId("offer-later-fee")).toHaveCount(0);
  await drawer.getByTestId("send-offer-letter").click();
  await expect.poll(() => sql(`select status from public.enrollment_applications where id = '${id}'`)).toBe("offer_issued");
  const bytes = letterBytes(id);
  const pages = await pdfPages(bytes);
  expect(pages.join(" ")).not.toContain("Not charged");
  await mc7SignFromLink(browser, id, "mc7-sign-1-course", "100000");
  const signed = await pdfPages(letterBytes(id, "signed_content"));
  if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/mc7-one-course-letter-signed.pdf`, letterBytes(id, "signed_content"));
  expect(signed.length).toBe(pages.length);
  expect(signed.join(" ")).toContain(c.code);
  expect(signed.find((p) => /Student Signature/.test(p)) ?? "").toContain(mc7SignerName(id));
  await expect.poll(() => sql(`select coalesce(string_agg(v.total_cents::text, ','), '') from public.student_invoices v where v.application_id = '${id}' and v.initial_fee`), { timeout: 30_000 }).toBe("100000");
  await mc7IssueCoe(page, admin.id, id, tag);
  expect(sql(`select string_agg(e.status || ':' || (e.coe_number is not null)::text, ',') from public.intake_enrolments e where e.application_id = '${id}' and e.archived_at is null`), "one Qualification, Tentative, with the CoE number").toBe("tentative:true");
  expect(sql(`select count(*) from public.qualification_later_fees l join public.intake_enrolments e on e.id = l.enrolment_id where e.application_id = '${id}'`), "no later fee").toBe("0");
});

test("LOGI-DESIGN: on the Replace wizard's design step Logi is the design chat (three designs per message, one change of a picked design)", async ({ page }) => {
  const admin = await createAdmin("logi-design");
  const id = sql("select id from hr.sign_templates where name = 'Scholarship letter' and kind <> 'pdf' limit 1").trim();
  expect(id).not.toBe("");
  // the AI answer is stubbed (no provider in the lab): the document back with a marker, so every detail is kept
  const asked: Array<Record<string, unknown>> = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  await page.route(/\/functions\/v1\/document-signing(\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (body.action !== "template_design") return route.continue();
    asked.push(body);
    const said = (body.ask as { instruction?: string } | undefined)?.instruction ?? "";
    await route.fulfill({ headers: cors, json: { html: `<h2>Lab ${String(body.style)}</h2>${String(body.html)}`, missing: [], added: [], tries: 1, ...(said ? { prompt: `Lab prompt: ${said}` } : {}) } });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/staff/templates?replace=${id}`);
  await expect(page.getByTestId("replace-step-document")).toBeVisible();
  await expect(page.getByTestId("replace-next")).toBeEnabled();
  await page.getByTestId("replace-next").click();
  await page.getByTestId("replace-how-ai").click();
  await page.getByTestId("replace-next").click();
  await expect(page.getByTestId("replace-design")).toHaveCount(5);
  await expect(page.getByTestId("replace-design").filter({ hasText: "Lab" })).toHaveCount(5);
  // Logi opens beside the wizard as the design chat
  const logi = page.getByTestId("assistant-drawer");
  await expect(logi).toHaveCount(0);  // DESIGN-BOX: the text box is on this screen; Logi does not open
  await page.getByTestId("replace-logi-picture-input").setInputFiles({ name: "idea.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
  await page.getByTestId("replace-logi-input").fill("Navy headings and the amounts in a table");
  await page.getByTestId("replace-logi-send").click();
  await expect(page.getByTestId("replace-logi-reply")).toContainText("3 new designs");
  await expect(page.getByTestId("replace-design")).toHaveCount(8);
  const chat = asked.filter((b) => b.ask);
  expect(chat).toHaveLength(3);
  expect(chat[0].ask).toMatchObject({ instruction: "Navy headings and the amounts in a table", changing: false });
  expect(String(chat[0].picture)).toMatch(/^data:image\/jpeg;base64,/);
  await page.getByTestId("replace-design-prompt").first().locator("summary").click();
  await expect(page.getByTestId("replace-design-prompt").first()).toContainText("Lab prompt: Navy headings");
  await shot(page, "logi-design-replace");
  // pick one: the next message changes just that design
  await page.getByTestId("replace-design").nth(5).click();
  await page.getByTestId("replace-logi-input").fill("Smaller headings");
  await page.getByTestId("replace-logi-send").click();
  await expect(page.getByTestId("replace-logi-reply").last()).toContainText("changed copy");
  await expect(page.getByTestId("replace-design")).toHaveCount(9);
  const change = asked.filter((b) => b.ask).at(-1)!;
  expect(change.ask).toMatchObject({ instruction: "Smaller headings", changing: true, earlier: ["Navy headings and the amounts in a table"] });
  expect(change.picture ?? null).toBeNull();
  expect(String(change.html)).toContain("<h2>Lab");
  // LOGI-DESIGN-PLACES: the document template editor has the sign; Logi changes the text in the editor, and Undo takes it back
  await page.goto("/admin/staff/templates");
  const row = page.getByRole("row").filter({ hasText: "Agreement extension letter" });
  // the More menu sits past the right edge of the table at this window size: opened directly
  await row.locator("details summary").dispatchEvent("click");
  await row.getByTestId("template-edit").dispatchEvent("click");
  await expect(page.getByTestId("template-logi-sign")).toBeVisible();
  await expect(page.getByTestId("assistant-drawer")).toHaveCount(0);  // Logi waits for the sign in an editor
  await expect(logi).toHaveCount(0);  // DESIGN-BOX: the text box is on this screen; Logi does not open
  await page.getByTestId("template-logi-sign-input").fill("Put the key details in a table");
  await page.getByTestId("template-logi-sign-send").click();
  await expect(page.getByTestId("template-logi-sign-reply").last()).toContainText("Done");
  const edit = asked.filter((b) => b.ask).at(-1)!;
  expect(edit.ask).toMatchObject({ instruction: "Put the key details in a table", changing: true });
  await expect(page.getByText("Lab formal").first()).toBeVisible();
  await page.getByTestId("template-logi-sign-prompt").locator("summary").click();
  await expect(page.getByTestId("template-logi-sign-prompt")).toContainText("Lab prompt: Put the key details in a table");
  await shot(page, "logi-design-editor");
  await page.getByTestId("template-logi-sign-undo").click();
  await expect(page.getByText("Lab formal")).toHaveCount(0);
});

test("LOGI-DESIGN-PLACES: an Admin can switch Logi design off for a place; the sign and Logi's designer then stay away", async ({ page }) => {
  const admin = await createAdmin("logi-places");
  const id = sql("select id from hr.sign_templates where name = 'Scholarship letter' and kind <> 'pdf' limit 1").trim();
  // the Business rules answer with Logi design off on the New version step (the screens read it as they load)
  await page.route(/\/rest\/v1\/rpc\/business_rule_values/, async (route) => {
    const res = await route.fetch();
    const data = { ...(await res.json() as Record<string, unknown>), "design.logi_new_version": false };
    await route.fulfill({ response: res, json: data });
  });
  await page.route(/\/functions\/v1\/document-signing(\?|$)/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (route.request().method() !== "POST" || body.action !== "template_design") return route.continue();
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { html: `<h2>Lab ${String(body.style)}</h2>${String(body.html)}`, missing: [], added: [], tries: 1 } });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/staff/templates?replace=${id}`);
  await expect(page.getByTestId("replace-next")).toBeEnabled();
  await page.getByTestId("replace-next").click();
  await page.getByTestId("replace-how-ai").click();
  await page.getByTestId("replace-next").click();
  await expect(page.getByTestId("replace-design")).toHaveCount(5);
  await expect(page.getByTestId("replace-logi")).toHaveCount(0);
  await expect(page.getByTestId("assistant-drawer")).toHaveCount(0);
  expect(sql("select count(*) from public.business_rules where identifier like 'design.logi_%' and scope_key = ''").trim()).toBe("8");
});

test("LOGI-DESIGN-MORE: Logi designs a certificate's look and adds a checked letterhead; nothing is kept until the admin saves or applies", async ({ page }) => {
  const admin = await createAdmin("logi-more");
  const asked: Array<Record<string, unknown>> = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  // the AI answer is stubbed (no provider in the lab); the stub tries to change the signer too, which the screen must not take
  await page.route(/\/functions\/v1\/document-signing(\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (body.action !== "design_settings") return route.continue();
    asked.push(body);
    const said = (body.ask as { instruction?: string }).instruction ?? "";
    const settings = body.place === "certificate" ? { layout: "formal", accent: "#b8892d", show_qr: false }
      : { ...(body.current as Record<string, unknown>), name: "Logi navy", palette: { ...((body.current as { palette?: object }).palette ?? {}), primary: "#1f3a5f" } };
    await route.fulfill({ headers: cors, json: { settings, reply: `Lab design for: ${said}`, prompt: `Lab prompt: ${said}` } });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // certificate design: the look changes in the editor; the signer stays
  await page.goto("/admin/staff/templates?module=certificates");
  await page.getByTestId("certificate-template-row").first().getByRole("button", { name: "Edit" }).click();
  const editor = page.getByTestId("certificate-template-editor");
  const signer = await editor.getByPlaceholder("e.g. Hardik Amin").inputValue();
  await expect(editor.getByTestId("certificate-logi-sign")).toBeVisible();
  const logi = page.getByTestId("assistant-drawer");
  await expect(logi).toHaveCount(0);  // DESIGN-BOX: the text box is on this screen; Logi does not open
  await editor.getByTestId("certificate-logi-sign-input").fill("Formal with gold");
  await editor.getByTestId("certificate-logi-sign-send").click();
  await expect(editor.getByTestId("certificate-logi-sign-reply").last()).toContainText("Lab design for: Formal with gold");
  const cert = asked.at(-1)!;
  expect(cert).toMatchObject({ place: "certificate", ask: { instruction: "Formal with gold", changing: true } });
  expect(Object.keys(cert.current as object).sort()).toEqual(["accent", "dark", "layout", "show_contact", "show_logo", "show_qr"]);
  expect(JSON.stringify(cert.brand)).not.toMatch(/@|phone|address/i);
  await expect(editor.getByRole("radio").nth(2)).toBeChecked();  // Formal gold
  await expect(editor.getByPlaceholder("e.g. Hardik Amin")).toHaveValue(signer);
  await editor.getByTestId("certificate-logi-sign-prompt").locator("summary").click();
  await expect(editor.getByTestId("certificate-logi-sign-prompt")).toContainText("Lab prompt: Formal with gold");
  await shot(page, "logi-more-certificate");
  await editor.getByTestId("certificate-logi-sign-undo").click();
  await expect(editor.getByRole("radio").nth(2)).not.toBeChecked();
  await page.keyboard.press("Escape");
  // Letterhead designer: Logi adds one more design at the end, checked like the others
  // its designs need the organisation name and the RTO and CRICOS codes, which a fresh lab does not have (values already there stay)
  sql(`insert into public.cms_settings (id, name, legal_name, address, phone, email, website, rto, cricos, abn, primary_color)
    values (1, 'Skyline Institute of Technology', 'ZZ Legal Name Pty Ltd', 'Level 8, 310 King Street, Melbourne VIC 3000', '03 9125 1661', 'info@example.test', 'https://example.test/', '45989', '04114B', '20 643 760 721', '#ea6619')
    on conflict (id) do update set name = coalesce(nullif(cms_settings.name, ''), excluded.name), rto = coalesce(nullif(cms_settings.rto, ''), excluded.rto), cricos = coalesce(nullif(cms_settings.cricos, ''), excluded.cricos),
      address = coalesce(nullif(cms_settings.address, ''), excluded.address), legal_name = coalesce(cms_settings.legal_name, excluded.legal_name), website = coalesce(cms_settings.website, excluded.website), abn = coalesce(cms_settings.abn, excluded.abn)`);
  await page.goto("/admin/signing/templates");
  await page.getByTestId("letterhead-designer-open").click();
  await expect(page.getByTestId("letterhead-design").first()).toBeVisible({ timeout: 60_000 });
  // the ready-made designs arrive one after another: wait until their number stops changing before counting
  let before = -1;
  await expect.poll(async () => { const n = await page.getByTestId("letterhead-design").count(); const same = n === before; before = n; return same; }, { intervals: [1500], timeout: 60_000 }).toBe(true);
  await page.getByTestId("letterhead-logi-sign-input").fill("Navy and more formal");
  await page.getByTestId("letterhead-logi-sign-send").click();
  await expect(page.getByTestId("letterhead-logi-sign-reply").last()).toContainText("Lab design for: Navy and more formal");
  await expect(page.getByTestId("letterhead-design")).toHaveCount(before + 1);
  await expect(page.getByTestId("letterhead-design").last()).toContainText("Logi navy");
  expect(asked.at(-1)).toMatchObject({ place: "letterhead" });
  expect((asked.at(-1)!.brand as Record<string, unknown>).logoSrc).toBeUndefined();
  await shot(page, "logi-more-letterhead");
  await page.getByTestId("letterhead-logi-sign-undo").click();
  await expect(page.getByTestId("letterhead-design")).toHaveCount(before);
});

/** STUDIO-ONE-ENGINE: a policy is published only on an approved letterhead, so the lab needs one in use (made once). */
async function letterheadInUse(client: Awaited<ReturnType<typeof signedInClient>>) {
  if (sql("select count(*) from public.studio_defaults where slot = 'letterhead' and level = 'organisation'") !== "0") return;
  const call = async (fn: string, action: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const { item: footer } = await call("studio", "create", { kind: "footer", name: `ZZ Footer in use ${Date.now().toString(36)}`, content: { html: "<p>In use</p>" } });
  await call("studio", "submit", { item: footer }); await call("studio", "approve", { item: footer });
  const { item } = await call("studio", "create", { kind: "letterhead", name: `ZZ Letterhead in use ${Date.now().toString(36)}`, content: { page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } }, footer: { item: footer, version: sql(`select public.studio_latest_published('${footer}')`), mode: "follow" } } });
  await call("studio", "submit", { item }); await call("studio", "approve", { item });
  const change = await call("studio_rel", "set_default", { item, level: "organisation" });
  if (change.set) await call("studio_rel", "approve", { set: change.set });
}

test("STUDIO-RELATIONS: defaults (one per kind, published only), and the letterhead moves to the header in use and to its new version, once each time", async ({ page }) => {
  const admin = await createAdmin("studio-relations");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const make = async (kind: string, name: string, content: Record<string, unknown>, publish = true) => {
    const r = await client.rpc("studio", { p_action: "create", p_args: { kind, name, content } });
    expect(r.error).toBeNull();
    const item = (r.data as { item: string }).item;
    if (publish) {
      expect((await client.rpc("studio", { p_action: "submit", p_args: { item } })).error).toBeNull();
      expect((await client.rpc("studio", { p_action: "approve", p_args: { item } })).error).toBeNull();
    }
    return item;
  };
  const current = (item: string) => sql(`select public.studio_latest_published('${item}')`);
  const number = (item: string) => sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_latest_published('${item}')`);
  const a = await make("header", `ZZ Rel A ${tag}`, { html: "<p>Header A</p>" }), b = await make("header", `ZZ Rel B ${tag}`, { html: "<p>Header B</p>" });
  const draft = await make("header", `ZZ Rel draft ${tag}`, { html: "<p>Draft</p>" }, false);
  const page0 = { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } };
  const lh = await make("letterhead", `ZZ Rel letterhead ${tag}`, { page: page0, header: { item: a, version: current(a), mode: "follow" } });
  const before = number(lh);
  // the server refuses a draft as the default
  expect((await client.rpc("studio_rel", { p_action: "set_default", p_args: { item: draft, level: "organisation" } })).error?.message).toMatch(/Publish it first/);
  // Lab only: an earlier run's header in use. Cleared before Document Studio is opened, which would move this letterhead to it first.
  sql("delete from public.studio_defaults where slot = 'header'");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // DOCUMENTS-REGISTER: one list of every document made, with its status chips
  await page.goto("/admin/studio?s=register");
  await expect(page.getByTestId("documents-register")).toBeVisible();
  await expect(page.getByTestId("register-chip-signed")).toBeVisible();
  await expect(page.getByTestId("register-table").or(page.getByTestId("register-empty"))).toBeVisible();
  await page.getByTestId("register-search").fill("zz-nothing-matches-this");
  await expect(page.getByTestId("register-empty")).toHaveText("Nothing matches.");
  // the areas
  await page.goto("/admin/studio");
  for (const id of ["brand", "policies", "forms", "documents", "emails", "certificates"]) await expect(page.getByTestId(`studio-area-${id}`)).toBeVisible();
  await page.goto(`/admin/studio?s=headers&open=${draft}`);
  await expect(page.getByTestId("studio-make-default")).toBeDisabled();
  // make B the organisation default; the list and the Defaults screen show it
  await page.goto(`/admin/studio?s=headers&open=${b}`);
  await page.getByTestId("studio-make-default").click();
  await page.getByTestId("studio-default-confirm").click();  // the effect is shown first
  // one header in use: the letterhead that used header A moves to B in the same click, on its second digit
  await expect.poll(() => sql("select string_agg(item_id::text, ',') from public.studio_defaults where slot = 'header' and level = 'organisation'"), { timeout: 30_000 }).toBe(b);
  const base = (lh0: string) => lh0.split(".")[0];
  await expect.poll(() => number(lh), { timeout: 30_000 }).toBe(`${base(before)}.1.0.0`);
  const header = () => sql(`select child_version_id from public.studio_links where parent_version_id = public.studio_latest_published('${lh}') and role = 'header'`);
  expect(header()).toBe(current(b));
  await page.goto(`/admin/studio?s=headers&open=${b}`);
  await expect(page.getByTestId("studio-default-badge")).toContainText("Default header");
  await shot(page, "studio-defaults");
  // a department default, from Relationships
  await page.goto(`/admin/studio?s=headers&open=${a}`);
  await page.getByTestId("studio-tab-used").click();
  await page.getByTestId("studio-default-level").selectOption("department");
  await page.getByTestId("studio-default-scope").fill(`ZZ Admissions ${tag}`);
  await page.getByTestId("studio-default-set").click();
  await expect(page.getByTestId("studio-default-for")).toContainText(`ZZ Admissions ${tag}`);
  // a new approved version of the header in use: the letterhead is listed and updated in one approval
  expect((await client.rpc("studio", { p_action: "checkout", p_args: { item: b } })).error).toBeNull();
  expect((await client.rpc("studio", { p_action: "checkin", p_args: { item: b, note: "new address", content: { html: "<p>Header B, new address</p>" } } })).error).toBeNull();
  expect((await client.rpc("studio", { p_action: "submit", p_args: { item: b } })).error).toBeNull();
  expect((await client.rpc("studio", { p_action: "approve", p_args: { item: b } })).error).toBeNull();
  await page.goto(`/admin/studio?s=headers&open=${b}`);
  // Document Studio finishes what follows an approved version by itself when it opens; the letterhead moves once
  await expect.poll(() => number(lh), { timeout: 30_000 }).toBe(`${base(before)}.2.0.0`);
  expect(header()).toBe(current(b));
  expect(sql(`select count(*) from public.studio_versions where item_id = '${lh}' and state = 'published'`), "the earlier letterhead versions stay").toBe("3");
});

test("STUDIO-WORKFLOWS: the live enrolment letter is brought into Studio, approved, connected, and written back to the workflow's own template", async ({ page }) => {
  const admin = await createAdmin("studio-workflows");
  const client = await signedInClient(admin.email);
  const live = () => sql("select version || '|' || (body_html like '%{{letter.%') from hr.sign_templates where category = 'enrolment_letter' and is_default and status = 'active' and deleted_at is null");
  const before = Number(live().split("|")[0]);
  sql("update public.studio_connections set active = false, ended_at = now(), ended_note = 'lab: earlier run' where active and workflow = 'enrolment_letter'");  // lab only
  // Lab only: a letter that is already in Studio is opened, not made again, so an earlier run's copy is retired first.
  sql("update public.studio_items set status = 'retired' where kind = 'document_template' and doc_type = 'Enrolment letter' and status = 'active'");
  // Lab only: the live letter as one that never came from Studio (the same wording again makes no new version).
  sql("set session_replication_role = replica; update hr.sign_templates set studio_version = null where category = 'enrolment_letter' and is_default");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=workflows");
  const card = page.getByTestId("studio-workflow-enrolment_letter");
  // WORKFLOW-TABLE: each workflow is a row; its card opens in a drawer
  await expect(page.getByTestId("workflow-row-student_offer_letter")).toContainText("Letter of Offer");
  await page.getByTestId("workflow-row-enrolment_letter").click();
  await card.getByTestId("studio-import-enrolment_letter").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 30_000 });
  const item = sql("select id from public.studio_items where kind = 'document_template' and doc_type = 'Enrolment letter' order by created_at desc limit 1");
  expect(item).not.toBe("");
  // every field of the live letter became a variable filled from the record
  expect(Number(sql(`select jsonb_array_length(content -> 'variables') from public.studio_versions where item_id = '${item}' order by created_at desc limit 1`))).toBeGreaterThan(2);
  expect(sql(`select count(*) from public.studio_versions v, jsonb_array_elements(v.content -> 'variables') x where v.item_id = '${item}' and x #>> '{source,kind}' = 'record' and x #>> '{source,field}' like 'letter.%'`)).not.toBe("0");
  expect(Number(live().split("|")[0]), "bringing it in changes nothing in the workflow").toBe(before);
  // approve, connect, and put it into the workflow
  expect((await client.rpc("studio", { p_action: "submit", p_args: { item } })).error).toBeNull();
  expect((await client.rpc("studio", { p_action: "approve", p_args: { item } })).error).toBeNull();
  await page.goto("/admin/studio?s=workflows");
  await page.getByTestId("workflow-row-enrolment_letter").click();
  await card.getByTestId("studio-connect").click();
  await page.getByTestId("studio-connect-template").selectOption(item);
  await page.getByTestId("studio-connect-confirm").click();
  // connecting puts the approved version into the workflow at once
  await expect(card).toContainText("Up to date", { timeout: 30_000 });
  const after = live().split("|");
  expect(Number(after[0]), "the workflow's own template got a new version").toBeGreaterThan(before);
  expect(after[1], "printed with the workflow's own field names").toBe("true");
  expect(sql(`select applied_version = public.studio_latest_published('${item}') from public.studio_connections where active and workflow = 'enrolment_letter'`)).toBe("t");
  expect(Number(sql("select count(*) from hr.sign_template_versions v join hr.sign_templates t on t.id = v.template_id where t.category = 'enrolment_letter' and t.is_default")), "earlier versions stay").toBeGreaterThan(0);
  await shot(page, "studio-workflows");
  // a retired copy keeps its name, so the letter brought in after it gets the next free one (it was refused: "pick another name")
  sql("update public.studio_connections set active = false, ended_at = now(), ended_note = 'lab: retired' where active and workflow = 'enrolment_letter'");  // lab only
  sql(`update public.studio_items set status = 'retired' where id = '${item}'`);  // lab only
  await page.goto("/admin/studio?s=workflows");
  await page.getByTestId("workflow-row-enrolment_letter").click();
  await card.getByTestId("studio-import-enrolment_letter").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 30_000 });
  expect(sql(`select n.id <> o.id and n.name like regexp_replace(o.name, ' \\(\\d+\\)$', '') || ' (%)' from public.studio_items o, lateral (select id, name from public.studio_items where kind = 'document_template' and doc_type = 'Enrolment letter' and status = 'active' order by created_at desc limit 1) n where o.id = '${item}'`)).toBe("t");
});

test("STUDIO-FORMS: the enrolment form is managed in Studio: a question is added in a draft, previewed online and in the PDF, published, and asked of new applications only", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = await createAdmin("studio-forms");
  const agency = wfAgency("studio forms"), tag = person("wf-sf").local.slice(-6), label = `ZZ support ${tag}?`;
  const live = () => sql("select version || '|' || coalesce(form ->> 'added' like '%" + label + "%', false)::text from hr.sign_templates where category = 'application_form' and is_default and status = 'active' and deleted_at is null");
  const end = () => sql("update public.studio_connections set active = false, ended_at = now(), ended_note = 'lab: test over' where active and workflow = 'application_form'"); // lab only
  const draft = (name: string) => wfApplication(agency, "draft", name, { student_id: sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', '${name}', '${name.replace(/ /g, ".").toLowerCase()}@example.test') returning id`).split("\n")[0] });
  end();
  const started = Number(live().split("|")[0]);
  try {
    await signInThroughTheForm(page, admin.email);
    await expect(page).toHaveURL(/\/admin/);
    await page.goto("/admin/studio?s=workflows");
    const card = page.getByTestId("studio-workflow-application_form"), drawer = page.getByTestId("studio-item");
    await page.getByTestId("workflow-row-application_form").click();
    await card.getByTestId("studio-import-application").click();
    await expect(drawer).toBeVisible({ timeout: 40_000 });
    const item = sql("select id from public.studio_items where kind = 'form_template' and doc_type = 'Application for Enrolment' and status = 'active' order by created_at desc limit 1");
    expect(sql(`select coalesce(i.working_content, v.content) ->> 'form_kind' from public.studio_items i join lateral (select content from public.studio_versions where item_id = i.id order by created_at desc limit 1) v on true where i.id = '${item}'`), "the questions come with it").toBe("application_form");
    const items = sql("select count(*) from public.studio_items");
    await page.goto("/admin/studio?s=workflows");
    await page.getByTestId("workflow-row-application_form").click();
    await card.getByTestId("studio-import-application").click();
    await expect(drawer).toBeVisible({ timeout: 40_000 });
    expect(sql("select count(*) from public.studio_items"), "brought in again: nothing is made twice").toBe(items);
    expect(live(), "nothing live changes").toBe(`${started}|false`);

    // a draft: the question, its help, its choices; a protected question stays, with the reason
    await drawer.getByTestId("studio-tab-questions").click();
    await drawer.getByTestId("studio-form-edit").click();
    await expect(drawer.getByTestId("form-question-passport_number")).toContainText("Stays:", { timeout: 30_000 });
    await expect(drawer.getByTestId("form-question-passport_number").getByTestId("question-remove")).toHaveCount(0);
    await drawer.getByTestId("form-add").click();
    await drawer.getByTestId("field-label").fill(label);
    await drawer.getByTestId("field-type").selectOption("choice");
    // QUESTION-EDITOR: choices are edited one by one (a new choice question starts with two empty options)
    await drawer.getByTestId("field-choice").nth(0).fill("Yes, please");
    await drawer.getByTestId("field-choice").nth(1).fill("No, thank you");
    await drawer.getByTestId("field-step").selectOption("study");
    await drawer.getByTestId("field-required").check();
    if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/studio-form-questions.png` });
    await drawer.getByTestId("studio-tab-preview").click();
    await expect(drawer.getByTestId("form-preview")).toContainText(label);
    await expect(drawer.getByTestId("studio-form-pdf").locator("canvas").first()).toBeVisible({ timeout: 40_000 });
    if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/studio-form-preview.png` });
    expect(live(), "a draft is not live").toBe(`${started}|false`);
    const before = draft(`Zz Before ${tag}`);
    await page.getByTestId("studio-checkin-note").fill("Asks about support");
    await page.getByTestId("studio-publish-now").click();
    await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'published'`), { timeout: 30_000 }).not.toBe("0");
    expect(live(), "published in Studio but not connected").toBe(`${started}|false`);

    // connected from the form's own drawer: one live version with the question and the PDF
    await drawer.getByTestId("studio-tab-connections").click();
    await drawer.getByTestId("studio-connect").click();
    await page.getByTestId("studio-connect-confirm").click();
    await expect(drawer.getByTestId("studio-workflow-status")).toHaveText("Up to date", { timeout: 30_000 });
    expect(live()).toBe(`${started + 1}|true`);
    await shot(page, "studio-form-connection");

    // the applicant is asked it, the one who started before is not
    const after = draft(`Zz After ${tag}`);
    const asked = (id: string) => sql(`select coalesce(data #>> '{form,fields,added}', '') like '%${label}%' from public.enrollment_applications where id = '${id}'`);
    expect(asked(before)).toBe("f"); expect(asked(after)).toBe("t");
    const learner = await wfPortalUser("sf-student", agency, "student", sql(`select student_id from public.enrollment_applications where id = '${after}'`));
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), form = await context.newPage();
    await signInThroughTheForm(form, learner.email);
    await expect(form).toHaveURL(/\/(agency|portal)/, { timeout: 30_000 });
    // the student's own application asks it, on Study details
    sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at, sent_by) values ('${after}', 'with_student', now(), (select auth_user_id from public.cms_users where email = '${admin.email}'))`);
    const study = (p: Page) => p.getByTestId("application-cards").locator("section", { has: p.getByRole("heading", { name: /study/i }) }).first().getByTestId("card-edit").click({ timeout: 40_000 });
    await form.goto(`/agency/applications/${after}`);
    await form.getByRole("button", { name: "I have read this notice" }).click({ timeout: 40_000 });
    await study(form);
    await expect(form.getByText(label).first()).toBeVisible({ timeout: 30_000 });
    if (process.env.E2E_SHOTS_DIR) await form.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/studio-form-wizard.png` });
    // the policies panel both signing pages show: the student may read their own form's policies, and a failure is said, not hidden
    const policies = async (id: string) => form.evaluate(async (application) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const panel = await load("/src/pages/agency/components/FormPolicies.tsx"), react = await load("/node_modules/.vite/deps/react.js"), dom = await load("/node_modules/.vite/deps/react-dom_client.js");
      const box = document.createElement("div"); document.body.append(box);
      (dom.default ?? dom).createRoot(box).render((react.default ?? react).createElement(panel.default, { applicationId: application }));
      for (let i = 0; i < 50 && !box.textContent; i++) await new Promise((r) => setTimeout(r, 100));
      const text = box.textContent ?? ""; box.remove(); return text;
    }, id);
    expect(await policies(after)).toBe("");  // this form has none
    expect(await policies("00000000-0000-0000-0000-000000000000")).not.toContain("ZZ refund");
    await form.route("**/rpc/application_form_policies*", (r) => r.fulfill({ json: [{ name: "ZZ Refund Policy", number: "1.0.0.0", html: "<p>ZZ refund wording</p>" }] }));
    expect(await policies(after)).toMatch(/Policies of this form.*ZZ Refund Policy.*1\.0\.0\.0.*ZZ refund wording/s);
    await form.unroute("**/rpc/application_form_policies*");
    await form.route("**/rpc/application_form_policies*", (r) => r.fulfill({ status: 500, json: { message: "down" } }));
    expect(await policies(after)).toContain("could not be shown");
    // answered by staff on one sent back for changes: saved, and there when the page is opened again
    const second = wfApplication(agency, "action_required", `Zz Second ${tag}`);
    await page.goto(`/admin/applications/${second}`);
    await study(page);
    const question = page.locator(`[data-field^=x_]`).filter({ hasText: label });
    await question.getByRole("combobox").click();
    await page.getByRole("option", { name: "No, thank you" }).click();
    await expect.poll(() => sql(`select (data -> 'values')::text like '%No, thank you%' from public.enrollment_applications where id = '${second}'`), { timeout: 30_000 }).toBe("t");
    await page.reload();
    await study(page);
    await expect(question).toContainText("No, thank you", { timeout: 30_000 });
    await context.close();

    // the old editor sends the Admin to Studio; the application page names the exact version
    await page.goto("/admin/staff/templates?module=students");
    const row = page.locator(`[data-testid=template-row][data-template-id="${sql("select id from hr.sign_templates where category = 'application_form' and is_default and deleted_at is null")}"]`);
    await expect(row.getByTestId("template-in-studio")).toBeVisible({ timeout: 30_000 });
    await expect(row.getByTestId("template-fields")).toHaveCount(0);
    await page.goto(`/admin/applications/${after}?stage=review`);
    await page.getByTestId("form-audit").locator("summary").click();
    await expect(page.getByTestId("form-audit")).toContainText("Put in use");
    await shot(page, "studio-form-audit");
  } finally { end(); }
});

test("STUDIO-FORMS-REST: the agent forms and the staff registration form are managed in Studio by their questions, a new staff member answers the added question, and a parent reads the policies", async ({ page, browser }) => {
  test.setTimeout(200_000);
  const admin = await createAdmin("studio-rest");
  const tag = person("wf-sr").local.slice(-6), KINDS = "('agent_application_form', 'staff_registration_form')";
  const live = (key: string, label: string) => sql(`select version || '|' || coalesce(form ->> 'added' like '%${label}%', false)::text from hr.sign_templates where system_key = '${key}' and deleted_at is null`);
  const end = () => sql(`update public.studio_connections set active = false, ended_at = now(), ended_note = 'lab: test over' where active and workflow in ${KINDS}; update public.studio_items set status = 'retired' where id in (select item_id from public.studio_versions where content ->> 'form_kind' in ${KINDS}); update hr.sign_templates set form = null, version = version + 1 where system_key in ${KINDS} and form is not null and deleted_at is null`); // lab only
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  if (sql("select count(*) from hr.sign_templates where system_key = 'agent_application_form' and deleted_at is null") === "0") {
    const jwt = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.endsWith("-auth-token")); return k ? (JSON.parse(localStorage.getItem(k)!) as { access_token: string }).access_token : ""; });
    const body = new FormData(); body.set("data", JSON.stringify({ action: "agent_onboarding_install", which: "form" })); body.set("file", new Blob([new Uint8Array(readFileSync("public/templates/agent_application_form_template_blank.pdf"))], { type: "application/pdf" }), "form.pdf");
    const r = await fetch(`${E2E_API_URL}/functions/v1/document-signing`, { method: "POST", headers: { authorization: `Bearer ${jwt}`, apikey: E2E_ANON_KEY }, body }); expect(r.status, await r.text()).toBeLessThan(300);
  }
  end();
  const view = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${name}.png` }); };
  const drawer = page.getByTestId("studio-item");
  /** Brings a form in, adds one question, looks at the preview, publishes and connects it. */
  const manage = async (key: string, step: string, preview: () => Promise<void>) => {
    const label = `ZZ ${key.slice(0, 5)} ${tag}?`, started = Number(live(key, label).split("|")[0]), pages = () => sql(`select coalesce(source_hash, 'none') from hr.sign_templates where system_key = '${key}' and deleted_at is null`), before = pages();
    await page.goto("/admin/studio?s=workflows");
    await page.getByTestId(`studio-import-${key}`).click();
    await expect(drawer).toBeVisible({ timeout: 40_000 });
    await expect(drawer.getByTestId("studio-tab-questions")).toBeVisible();
    await expect(drawer.getByTestId("studio-tab-content"), "its pages are not designed here").toHaveCount(0);
    await drawer.getByTestId("studio-form-edit").click();
    await drawer.getByTestId("form-add").click();
    await drawer.getByTestId("field-label").fill(label);
    await drawer.getByTestId("field-type").selectOption("yes_no");
    await drawer.getByTestId("field-step").selectOption(step);
    await drawer.getByTestId("field-required").check();
    await drawer.getByTestId("studio-tab-preview").click();
    await expect(drawer.getByTestId("form-preview")).toContainText(label);
    await preview();
    await page.getByTestId("studio-checkin-note").fill("Asks one more question");
    await page.getByTestId("studio-publish-now").click();
    await drawer.getByTestId("studio-tab-connections").click();
    await expect(drawer.getByTestId("studio-connect")).toBeEnabled({ timeout: 30_000 });
    expect(live(key, label), "published but not connected").toBe(`${started}|false`);
    await drawer.getByTestId("studio-connect").click();
    await page.getByTestId("studio-connect-confirm").click();
    await expect(drawer.getByTestId("studio-workflow-status")).toHaveText("Up to date", { timeout: 40_000 });
    expect(live(key, label)).toBe(`${started + 1}|true`);
    expect(pages(), "the uploaded pages stay").toBe(before);
    return label;
  };
  try {
    await manage("agent_application_form", "agency", async () => {
      await expect(drawer.getByTestId("studio-form-pdf").locator("canvas").first()).toBeVisible({ timeout: 40_000 });
      await drawer.getByTestId("form-preview").locator("#preview-own-agent_legal_entity").fill("Zz Pty Ltd"); // Skyline's own question is a real box
      await view("studio-agent-form");
    });
    const label = await manage("staff_registration_form", "personal", async () => {
      await expect(drawer.getByTestId("studio-form-online")).toBeVisible();
      await expect(drawer.getByTestId("studio-form-pdf").locator("canvas").first()).toBeVisible({ timeout: 40_000 }); // its answers print as a PDF
      await expect(drawer.getByTestId("form-preview")).not.toContainText("tax-free threshold");
      await drawer.getByTestId("form-preview").locator("#preview-own-tax_residency").click(); await page.getByRole("option", { name: "Australian resident for tax purposes" }).click();
      await expect(drawer.getByTestId("form-preview")).toContainText("tax-free threshold"); // and its conditions work
      await view("studio-staff-form");
    });
    // the Forms table says where each form is connected (FORMS-TIDY: no PDF column)
    await page.goto("/admin/studio?s=forms");
    const listed = (name: RegExp) => page.getByTestId("studio-row").filter({ hasText: name }).filter({ has: page.getByTestId("studio-row-connected").filter({ hasText: /uses/ }) });
    await expect(listed(/Staff registration form/).first()).toBeVisible({ timeout: 30_000 });
    await expect(listed(/Agent Application Form/i).first()).toBeVisible();
    await page.goto("/admin/staff/templates");
    await expect(page.getByTestId("template-row").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("template-row").filter({ hasText: "Staff registration form" })).toHaveCount(0);

    // a new staff member is asked it, cannot go on without it, and the employee page shows the answer
    const token = randomBytes(32).toString("base64url"), mail = `zz.rest.${tag}@example.test`;
    const profile = sql(`insert into hr.staff_profiles(email, first_name, last_name) values ('${mail}', 'Zz', 'Rest') returning id`).split("\n")[0];
    sql(`update hr.staff_profiles set status = 'invited', is_australian_citizen = true, date_of_birth = '1990-05-06', nationality = 'Australian', passport_number = 'PE1234567', phone_e164 = '+614${String(Date.now()).slice(-8)}', address_street = '1 E2E St', address_suburb = 'Melbourne', address_state = 'VIC', address_postcode = '3000', address_country = 'Australia', emergency_name = 'Em', emergency_relationship = 'Sibling', emergency_phone_e164 = '+61422333444' where id = '${profile}';
      insert into hr.staff_invites(profile_id, purpose, token_hash, created_by, expires_at) select '${profile}', 'documents', '${createHash("sha256").update(token).digest("hex")}', auth_user_id, now() + interval '1 day' from public.cms_users where email = '${admin.email}';
      set session_replication_role = replica; -- lab only: a passport that is already there (the upload check has its own tests)
      with a as (insert into hr.staff_applications(profile_id) values ('${profile}') returning id) insert into hr.staff_documents(application_id, profile_id, category, storage_path, filename, mime_type, file_size, extraction_status, expiry_date) select id, '${profile}', 'Passport', '${profile}/zz.pdf', 'zz.pdf', 'application/pdf', 10, 'no_fields', '2030-01-01' from a`);
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), form = await context.newPage();
    await form.goto(`/staff/onboard#t=${token}`);
    const step = form.getByTestId("staff-stepper").getByRole("button", { name: /Personal/ }), question = form.locator("[data-field^=x_]").filter({ hasText: label });
    await step.click({ timeout: 30_000 });
    await expect(question).toBeVisible({ timeout: 30_000 });
    await form.getByTestId("staff-next").click();
    await expect(question).toContainText("Answer");
    await question.getByRole("combobox").or(question.getByRole("radio", { name: "Yes" })).first().click();
    if (await form.getByRole("option", { name: "Yes" }).count()) await form.getByRole("option", { name: "Yes" }).click();
    await expect.poll(() => sql(`select answers::text like '%"Yes"%' from hr.staff_form_answers where profile_id = '${profile}'`), { timeout: 20_000 }).toBe("t");
    await shot(form, "staff-form-question");
    await form.reload(); await step.click({ timeout: 30_000 });
    await expect(question).toContainText("Yes");
    await page.goto(`/admin/staff/${profile}`);
    await expect(page.getByTestId("staff-registration-questions")).toContainText(label, { timeout: 30_000 });
    await expect(page.getByTestId("staff-registration-questions")).toContainText("Yes");
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 40_000 }), page.getByTestId("staff-registration-pdf").click()]);
    expect(file.suggestedFilename()).toBe("Staff registration form - Zz Rest.pdf");
    const printed = readFileSync((await file.path())!);
    if (process.env.E2E_SHOTS_DIR) await file.saveAs(`${process.env.E2E_SHOTS_DIR}/staff-registration-form.pdf`);
    expect(printed.subarray(0, 5).toString()).toBe("%PDF-"); expect(printed.length).toBeGreaterThan(2000);
    await shot(page, "staff-registration-questions");

    // the parent: the policies are there once the code is confirmed (the database part is in application_student_signs.sql)
    let confirmed = false;
    await form.route("**/functions/v1/student-application-invite**", async (r) => {
      const action = (r.request().postDataJSON() as { action: string } | null)?.action, headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type, x-region" };
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
      if (action === "guardian_verify") confirmed = true;
      return r.fulfill({ headers, json: action === "guardian_open" ? { studentName: "Zz Minor", reference: null, guardianName: "Pat Parent", relationship: "Mother", email: "p***@example.test", verified: confirmed, expiresAt: new Date(Date.now() + 172_800_000).toISOString(),
        declarations: [], policies: confirmed ? [{ name: "ZZ Refund Policy", number: "1.0.0.0", html: "<p>ZZ refund wording</p>" }] : [] } : { ok: true } });
    });
    await form.goto(`/guardian-sign#t=${randomBytes(32).toString("base64url")}`);
    await form.getByRole("button", { name: "Email me a code" }).click();
    await expect(form.getByTestId("guardian-sign")).not.toContainText("ZZ Refund Policy");
    await form.getByTestId("guardian-code").fill("123456");
    await form.getByRole("button", { name: "Check code" }).click();
    await expect(form.getByTestId("guardian-sign")).toContainText("ZZ Refund Policy");
    await shot(form, "guardian-policies");
    await context.close();
  } finally { end(); }
});

test("UNIVERSAL-FORMS: a new form is made in Studio, its questions are read from a file, it is published to students, staff and agents, they answer it, and Studio counts the answers", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("studio-uf");
  const tag = person("wf-uf").local.slice(-6), name = `ZZ Parking survey ${tag}`;
  const agency = wfAgency("universal forms");
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ Excursion %' or name like 'ZZ Feedback %' or name like 'ZZ Parking survey %')");  // lab only: earlier runs
  const studentId = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Uf Student ${tag}', 'zz.uf.student.${tag}@example.test') returning id`).split("\n")[0];
  const student = await wfPortalUser("uf-student", agency, "student", studentId), agent = await wfPortalUser("uf-agent", agency, "agent");
  // lab only: an active staff member with a login (the staff journey has its own tests)
  const staff = person("uf-staff"), staffAuth = await createAuthUser(staff.email);
  sql(`set session_replication_role = replica; with p as (insert into hr.staff_profiles(email, first_name, last_name, status, auth_user_id) values ('${staff.email}', 'Zz', 'UfStaff', 'active', '${staffAuth}') returning id)
    insert into hr.staff_applications(profile_id, requested_role) select id, 'admin' from p`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // the file's questions are read by the reader the Fields editor uses; here its answer is given (no AI in the lab)
  const asked: string[] = [];
  await page.route("**/functions/v1/document-signing**", async (route) => {
    const raw = route.request().postData() ?? "";
    if (!raw.startsWith("{") || (JSON.parse(raw) as { action?: string }).action !== "document_read") return route.continue();
    asked.push(raw);
    return route.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ filled: false, fields: [
      { label: "Do you drive to campus?", type: "yes_no", required: true }, { label: "Car number plate", type: "text", required: true, showIf: { label: "Do you drive to campus?", equals: ["Yes"] } },
      { label: "Which campus?", type: "choice", choices: ["Melbourne", "Perth"], required: false }] }) });
  });
  // 1. a new form, with no workflow
  await page.goto("/admin/studio?s=forms");
  await page.getByTestId("studio-new").click();
  await expect(page.getByTestId("studio-new")).toHaveText(/Create form/);
  await page.getByTestId("studio-new-blank-form").click();
  await expect(page.getByTestId("fill-in-create-drawer")).toBeVisible();
  await expect(page.getByTestId("fill-in-new")).toBeDisabled();
  await page.getByTestId("fill-in-name").fill(name);
  await page.getByTestId("fill-in-new").click();
  await page.getByTestId("form-ask-create").click({ timeout: 40_000 });   // FORM-QUESTIONS-AI: no AI here, so it is created without questions
  const drawer = page.getByTestId("studio-item");
  await expect(drawer).toBeVisible({ timeout: 40_000 });
  const item = sql(`select id from public.studio_items where name = '${name}'`);
  await expect(drawer.getByTestId("fill-in-intro")).toBeVisible();
  await expect(drawer.getByTestId("studio-tab-questions")).toHaveText("Form Builder");
  await expect(drawer.getByTestId("studio-tab-content"), "it has no pages to design").toHaveCount(0);
  // a new form opens for editing by itself
  await expect(drawer.getByTestId("fill-in-file")).toBeVisible({ timeout: 30_000 });
  // 2. its questions from an uploaded form
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), sheet = doc.addPage([595, 842]);
  ["ZZ PARKING SURVEY", "Do you drive to campus?  Yes / No", "Car number plate: ____________", "Which campus?  Melbourne / Perth"].forEach((l, i) => sheet.drawText(l, { x: 40, y: 800 - i * 22, size: 11, font }));
  await drawer.getByTestId("fill-in-file").setInputFiles({ name: "zz-parking.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
  await expect(drawer.getByTestId("fill-in-read-note")).toContainText("3 questions were read from zz-parking.pdf", { timeout: 40_000 });
  expect(asked.length, "the file's own text was sent to the reader").toBe(1); expect(asked[0]).toContain("Car number plate");
  // 3. mandatory and dependent questions, as read and by hand
  await drawer.getByTestId("form-add").click();
  await drawer.getByTestId("field-label").fill("Anything else?");
  await drawer.getByTestId("field-type").selectOption("long_text");
  await drawer.getByTestId("studio-tab-preview").click();
  const preview = drawer.getByTestId("form-preview");
  await expect(preview).toContainText("Do you drive to campus?");
  // the preview starts with made-up answers (Yes): the dependent question goes when the answer changes, and comes back
  await preview.getByRole("radio", { name: "No" }).first().check();
  await expect(preview, "a dependent question waits for its answer").not.toContainText("Car number plate");
  await preview.getByRole("radio", { name: "Yes" }).first().check();
  await expect(preview).toContainText("Car number plate");
  await expect(drawer.getByTestId("studio-form-pdf").locator("canvas").first()).toBeVisible({ timeout: 40_000 });
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/universal-form-preview.png` });
  await page.getByTestId("studio-checkin-note").fill("First version");
  await page.getByTestId("studio-publish-now").click();
  await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'published'`), { timeout: 30_000 }).toBe("1");
  expect(sql(`select (content #>> '{form,added,0,required}') || '|' || (content #>> '{form,added,1,showIf,equals,0}') || '|' || (content #>> '{form,added,1,showIf,field}' = content #>> '{form,added,0,key}')::text || '|' || jsonb_array_length(content #> '{form,added}') from public.studio_versions where item_id = '${item}' and state = 'published'`)).toBe("true|Yes|true|4");
  // 4. published to the three workspaces
  expect(sql(`select count(*) from public.studio_form_live where item_id = '${item}'`), "published in Studio is not yet in a workspace").toBe("0");
  await drawer.getByTestId("studio-tab-connections").click();
  for (const who of ["student", "staff", "agent"]) await drawer.getByTestId(`fill-in-audience-${who}`).check();
  await drawer.getByTestId("fill-in-publish-button").click();
  await expect(drawer.getByTestId("fill-in-state")).toContainText("Students, Staff, Agents", { timeout: 30_000 });
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/universal-form-publish.png` });
  // 5. each of them answers it in their own workspace
  const answer = async (email: string, drives: boolean, shotName: string) => {
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), mine = await context.newPage();
    await signInThroughTheForm(mine, email);
    await expect(mine.getByTestId("my-forms-bar")).toContainText(name, { timeout: 60_000 });
    // a new student reads the privacy notice once, first
    const notice = mine.getByTestId("privacy-notice").getByRole("button");
    if (email === student.email) { await notice.click({ timeout: 30_000 }); await expect(notice).toHaveCount(0); }
    await mine.getByTestId("my-forms-open").click();
    const form = mine.getByTestId("my-form");
    await form.getByTestId("my-form-send").click();
    await expect(form.getByTestId("my-form-error")).toBeVisible();  // the mandatory question
    await expect(form).not.toContainText("Car number plate");
    await form.getByRole("radio", { name: drives ? "Yes" : "No" }).check();
    if (drives) {
      await expect(form).toContainText("Car number plate");
      await form.getByTestId("my-form-send").click();
      await expect(form.getByTestId("my-form-error")).toBeVisible();  // the dependent question is now mandatory
      await form.locator("[data-field]").filter({ hasText: "Car number plate" }).getByRole("textbox").fill("ZZ-123");
    }
    await shot(mine, shotName);
    await form.getByTestId("my-form-send").click();
    await expect(mine.getByTestId("my-forms-bar")).toContainText("was sent", { timeout: 30_000 });
    await expect(mine.getByTestId("my-forms-open")).toHaveCount(0);  // once each
    await context.close();
  };
  await answer(student.email, true, "universal-form-student");
  await answer(staff.email, false, "universal-form-staff");
  await answer(agent.email, false, "universal-form-agent");
  expect(sql(`select string_agg(audience || ':' || (answers ->> (select content #>> '{form,added,0,key}' from public.studio_versions where id = r.version_id)), ',' order by audience) from public.studio_form_responses r where item_id = '${item}'`)).toBe("agent:No,staff:No,student:Yes");
  // the answers, counted, in Studio
  await drawer.getByTestId("studio-tab-responses").click();
  const responses = drawer.getByTestId("fill-in-responses");
  await expect(responses.getByTestId("fill-in-total")).toHaveText("3", { timeout: 30_000 });
  for (const who of ["student", "staff", "agent"]) await expect(responses.getByTestId(`fill-in-count-${who}`)).toHaveText("1");
  const first = responses.getByTestId("fill-in-question").filter({ hasText: "Do you drive to campus?" });
  await expect(first).toContainText("3 of 3 answered");
  await expect(first.getByTestId("fill-in-bar").filter({ hasText: "No" })).toContainText("2 (67%)");
  await expect(first.getByTestId("fill-in-bar").filter({ hasText: "Yes" })).toContainText("1 (33%)");
  await expect(responses.getByTestId("fill-in-row")).toHaveCount(3);
  await expect(responses.getByTestId("fill-in-row").filter({ hasText: "Student" })).toContainText("ZZ-123");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/universal-form-responses.png` });
  // the Forms table names it; closing it takes it out of the workspaces and keeps the answers
  await drawer.getByTestId("studio-tab-connections").click();
  await drawer.getByTestId("fill-in-close").click();
  await expect(drawer.getByTestId("fill-in-state")).toContainText("Closed", { timeout: 30_000 });
  expect(sql(`select count(*) from public.studio_form_responses where item_id = '${item}'`)).toBe("3");
});

test("UNIVERSAL-FORMS-MORE: a fill-in form takes a file and a signature, an answer is changed, people are reminded, the answers download as a spreadsheet, and another form is answered anonymously", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("studio-ufm");
  const client = await signedInClient(admin.email);
  const tag = person("wf-ufm").local.slice(-6), name = `ZZ Excursion ${tag}`, anon = `ZZ Feedback ${tag}`;
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ Excursion %' or name like 'ZZ Feedback %' or name like 'ZZ Parking survey %')");  // lab only: earlier runs
  const agency = wfAgency("universal forms more");
  const studentId = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Ufm Student ${tag}', 'zz.ufm.student.${tag}@example.test') returning id`).split("\n")[0];
  const student = await wfPortalUser("ufm-student", agency, "student", studentId), agent = await wfPortalUser("ufm-agent", agency, "agent");
  const q = (key: string, label: string, type: string, required: boolean) => ({ key, label, type, required, step: "questions", by: "student" });
  const make = async (title: string, added: unknown[]) => {
    const r = await client.rpc("studio", { p_action: "create", p_args: { kind: "form_template", name: title, content: { title, form_kind: "custom_form", form: { removed: [], changed: {}, added }, blocks: [], variables: [] } } });
    expect(r.error?.message ?? "").toBe(""); const item = (r.data as { item: string }).item;
    for (const action of ["submit", "approve"]) expect((await client.rpc("studio", { p_action: action, p_args: { item } })).error?.message ?? "").toBe("");
    return item;
  };
  const item = await make(name, [q("x_zz_come", "Are you coming?", "yes_no", true), q("x_zz_proof", "Permission slip", "file", false), q("x_zz_sign", "Your signature", "signature", true)]);
  const feedback = await make(anon, [q("x_zz_rate", "Was the term good?", "yes_no", true)]);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  const drawer = page.getByTestId("studio-item");
  // published with "people can change their answer"; a form with a file or a signature cannot be anonymous
  await page.goto(`/admin/studio?s=forms&open=${item}`);
  await drawer.getByTestId("studio-tab-connections").click();
  await expect(drawer.getByTestId("fill-in-anonymous")).toBeDisabled();
  for (const who of ["student", "agent"]) await drawer.getByTestId(`fill-in-audience-${who}`).check();
  await drawer.getByTestId("fill-in-allow-changes").check();
  await drawer.getByTestId("fill-in-publish-button").click();
  await expect(drawer.getByTestId("fill-in-state")).toContainText("Students, Agents", { timeout: 30_000 });
  // the other form: anonymous, for agents
  await page.goto(`/admin/studio?s=forms&open=${feedback}`);
  await drawer.getByTestId("studio-tab-connections").click();
  await drawer.getByTestId("fill-in-audience-agent").check();
  await drawer.getByTestId("fill-in-anonymous").check();
  await expect(drawer.getByTestId("fill-in-allow-changes")).toBeDisabled();
  await drawer.getByTestId("fill-in-publish-button").click();
  await expect(drawer.getByTestId("fill-in-state")).toContainText("Agents", { timeout: 30_000 });

  // the student: a file, a signature, then a changed answer
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), mine = await context.newPage();
  await signInThroughTheForm(mine, student.email);
  await mine.getByTestId("privacy-notice").getByRole("button").click({ timeout: 60_000 });
  await mine.getByTestId("my-forms-open").click();
  const form = mine.getByTestId("my-form");
  await form.getByRole("radio", { name: "Yes" }).check();
  await form.locator("[data-field=x_zz_proof] input[type=file]").setInputFiles({ name: "slip.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a....") });
  await expect(form.locator("[data-field=x_zz_proof]")).toContainText("Only PDF, JPG and PNG files are taken.");
  await form.locator("[data-field=x_zz_proof] input[type=file]").setInputFiles({ name: "slip.pdf", mimeType: "application/pdf", buffer: await offerPdf(1) });
  await expect(form.locator("[data-field=x_zz_proof]")).toContainText("slip.pdf", { timeout: 30_000 });
  await form.getByTestId("my-form-send").click();
  await expect(form.getByTestId("my-form-error")).toBeVisible();  // the signature is mandatory
  await form.getByTestId("added-x_zz_sign-pad-typed").first().click();
  await form.getByTestId("added-x_zz_sign-pad-name").fill("Zz Ufm Student");
  await mine.waitForTimeout(800);  // the typed name becomes the signature picture a moment after typing
  await shot(mine, "universal-form-file-signature");
  await form.getByTestId("my-form-send").click();
  await expect(mine.getByTestId("my-forms-bar")).toContainText("was sent", { timeout: 30_000 });
  expect(sql(`select (answers ->> 'x_zz_come') || '|' || (answers ->> 'x_zz_proof') || '|' || (answers ->> 'x_zz_sign' like 'data:image/png;base64,%')::text || '|' || (select count(*) from storage.objects o where o.bucket_id = 'form-uploads' and o.name = r.files ->> 'x_zz_proof') from public.studio_form_responses r where item_id = '${item}'`)).toBe("Yes|slip.pdf|true|1");
  await mine.reload();
  await mine.getByTestId("my-forms-change-open").click({ timeout: 60_000 });
  await expect(form.getByRole("radio", { name: "Yes" })).toBeChecked();  // what was sent is there
  await form.getByRole("radio", { name: "No" }).check();
  await form.getByTestId("my-form-send").click();
  await expect(mine.getByTestId("my-forms-bar")).toContainText("was changed", { timeout: 30_000 });
  expect(sql(`select (answers ->> 'x_zz_come') || '|' || changes || '|' || (history #>> '{0,answers,x_zz_come}') from public.studio_form_responses where item_id = '${item}'`)).toBe("No|1|Yes");
  await context.close();

  // Studio: who has not answered, the reminder, the answers with the file and the signature, the spreadsheet
  await page.goto(`/admin/studio?s=forms&open=${item}`);
  await drawer.getByTestId("studio-tab-responses").click();
  const responses = drawer.getByTestId("fill-in-responses");
  await expect(responses.getByTestId("fill-in-total")).toHaveText("1", { timeout: 30_000 });
  await expect(responses.getByTestId("fill-in-waiting")).toContainText(/Not answered yet: [1-9]\d* \(.*Agents [1-9]/);
  const row = responses.getByTestId("fill-in-row");
  await expect(row.getByTestId("fill-in-row-changed")).toBeVisible();
  await expect(row.getByTestId("fill-in-row-signature")).toBeVisible();
  // the Admin opens the file: the storage rule lets an Admin sign a short-lived link to it
  const [signed] = await Promise.all([page.waitForResponse((r) => r.url().includes("/storage/v1/object/sign/form-uploads/"), { timeout: 30_000 }), row.getByTestId("fill-in-row-file").click()]);
  expect(signed.status()).toBe(200);
  for (const other of page.context().pages()) if (other !== page) await other.close();
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), responses.getByTestId("fill-in-export").click()]);
  const csv = readFileSync((await file.path())!, "utf8");
  expect(file.suggestedFilename()).toBe(`${name} - answers.csv`);
  expect(csv).toContain('"Reference","Who","Workspace","Sent","Changed","Version","Where it stands","Outcome","Are you coming?","Permission slip","Your signature"'); expect(csv).toMatch(/"F\d\d-\d{6}","E2E ufm-student","Students",.*"Received","","No","slip\.pdf","Signed"/);
  await drawer.getByTestId("studio-tab-connections").click();
  await drawer.getByTestId("fill-in-remind").click();
  await expect(drawer.getByTestId("fill-in-publish").getByRole("status")).toContainText("No email was sent", { timeout: 30_000 });
  await expect(drawer.getByTestId("fill-in-remind")).toBeDisabled();  // one a day
  expect(sql(`select count(*) from public.portal_notifications n join public.portal_profiles p on p.auth_user_id = n.recipient where n.event = 'form_reminder' and p.id = '${agent.profile}'`)).toBe("1");

  // the agent: a reminder, and the anonymous form
  const context2 = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), theirs = await context2.newPage();
  await signInThroughTheForm(theirs, agent.email);
  await expect(theirs.getByTestId("my-forms-bar")).toContainText("Reminder: You have 2 forms to fill in.", { timeout: 60_000 });
  await theirs.getByTestId("my-forms-open").click();
  await theirs.getByTestId("my-forms-list").locator("li").filter({ hasText: anon }).getByRole("button").click();
  const form2 = theirs.getByTestId("my-form");
  await expect(form2.getByTestId("my-form-anonymous")).toBeVisible();
  await form2.getByRole("radio", { name: "No" }).check();
  await form2.getByTestId("my-form-send").click();
  await expect(theirs.getByTestId("my-forms-bar")).toContainText("was sent", { timeout: 30_000 });
  await context2.close();
  expect(sql(`select coalesce(user_id::text, 'nobody') || '|' || person || '|' || (answers ->> 'x_zz_rate') || '|' || (select count(*) from public.studio_form_answered d where d.item_id = r.item_id) from public.studio_form_responses r where item_id = '${feedback}'`)).toBe("nobody||No|1");
  await page.goto(`/admin/studio?s=forms&open=${feedback}`);
  await drawer.getByTestId("studio-tab-responses").click();
  await expect(drawer.getByTestId("fill-in-row")).toContainText("Anonymous", { timeout: 30_000 });
  await expect(drawer.getByTestId("fill-in-row")).not.toContainText("ufm-agent");
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ Excursion %' or name like 'ZZ Feedback %' or name like 'ZZ Parking survey %')");  // lab only: the next test starts with no form open
});

test("FORM-REQUESTS: a Studio form sends a leave request into the existing workflow, with a draft, a reference, its status read from the workflow, and the Forms table by audience", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("studio-fr");
  const client = await signedInClient(admin.email);
  const tag = person("wf-fr").local.slice(-6), name = `ZZ Leave form ${tag}`;
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: earlier runs
  const agency = wfAgency("form requests");
  const studentId = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Fr Student ${tag}', 'zz.fr.student.${tag}@example.test') returning id`).split("\n")[0];
  const student = await wfPortalUser("fr-student", agency, "student", studentId);
  // the questions the leave workflow needs come from the server's own list
  const actions = (await client.rpc("studio_form_actions")).data as Array<{ key: string; questions: Array<Record<string, unknown>> }>;
  const added = actions.find((a) => a.key === "leave_request")!.questions.map((q) => ({ ...q, step: "questions", by: "student" }));
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "form_template", name, content: { title: name, form_kind: "custom_form", action: "leave_request", form: { removed: [], changed: {}, added }, blocks: [], variables: [] } } });
  expect(made.error?.message ?? "").toBe(""); const item = (made.data as { item: string }).item;
  for (const action of ["submit", "approve"]) expect((await client.rpc("studio", { p_action: action, p_args: { item } })).error?.message ?? "").toBe("");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  const drawer = page.getByTestId("studio-item");
  await page.goto(`/admin/studio?s=forms&open=${item}`);
  await expect(drawer.getByTestId("fill-in-action-select")).toHaveValue("leave_request", { timeout: 40_000 });  // Questions says what sending it does
  await drawer.getByTestId("studio-tab-connections").click();
  await expect(drawer.getByTestId("fill-in-sends")).toBeVisible();
  await expect(drawer.getByTestId("fill-in-anonymous")).toBeDisabled();
  await drawer.getByTestId("fill-in-audience-student").check();
  await drawer.getByTestId("fill-in-audience-staff").check();
  await expect(drawer.getByTestId("fill-in-publish-button")).toBeDisabled();  // a student request goes to students only
  await drawer.getByTestId("fill-in-audience-staff").uncheck();
  await drawer.getByTestId("fill-in-repeatable").check();
  await drawer.getByTestId("fill-in-publish-button").click();
  await expect(drawer.getByTestId("fill-in-state")).toContainText("Students", { timeout: 30_000 });

  // the student: a draft kept, then sent into the leave workflow
  const day = (n: number) => sql(`select ((now() at time zone 'Australia/Melbourne')::date + ${n})::text`);
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), mine = await context.newPage();
  await signInThroughTheForm(mine, student.email);
  await mine.getByTestId("privacy-notice").getByRole("button").click({ timeout: 60_000 });
  await mine.getByTestId("my-forms-open").click();
  const form = mine.getByTestId("my-form");
  await expect(form).toContainText("Sending it makes a leave of absence request.");
  await form.locator("[data-field=x_leave_from] input").fill(day(10));
  await form.locator("[data-field=x_leave_to] input").fill(day(11));
  await expect(form.getByTestId("my-form-draft")).toContainText("Saved as a draft", { timeout: 20_000 });
  await mine.reload();
  await expect(mine.getByTestId("my-forms-open")).toHaveText("Continue it", { timeout: 60_000 });
  await mine.getByTestId("my-forms-open").click();
  await expect(form.locator("[data-field=x_leave_from] input")).toHaveValue(day(10));  // the draft is back
  await form.getByTestId("my-form-send").click();
  await expect(form.getByTestId("my-form-error")).toBeVisible();  // the reason is mandatory
  await form.locator("[data-field=x_leave_reason]").getByRole("combobox").click(); await mine.getByRole("option", { name: "Sick", exact: true }).click();
  await form.getByTestId("my-form-send").click();
  await expect(mine.getByTestId("my-forms-bar")).toContainText(/was sent\. Thank you\. Your reference is F\d\d-\d{6}\./, { timeout: 30_000 });
  const leave = () => sql(`select count(*) || '|' || coalesce(min(status), '') from public.student_absence_requests where student_id = '${studentId}'`);
  expect(leave(), "one request in the leave register, made by its own workflow").toBe("1|pending");
  expect(sql(`select action || '|' || (record ->> 'kind') || '|' || exists (select 1 from public.student_absence_requests a where a.id::text = r.record ->> 'id')::text from public.studio_form_responses r where item_id = '${item}'`)).toBe("leave_request|leave|true");
  // where it stands is the workflow's own status
  await mine.getByTestId("my-forms-all").click();
  const requests = mine.getByTestId("my-requests");
  await expect(requests.getByTestId("my-request-status")).toHaveText("Waiting for approval", { timeout: 30_000 });
  sql(`update public.student_absence_requests set status = 'approved', decided_at = now(), decision_note = 'ZZ enjoy' where student_id = '${studentId}'`);  // lab only: approved in the leave workflow
  await mine.reload();
  await mine.getByTestId("my-forms-all").click({ timeout: 60_000 });
  await expect(requests.getByTestId("my-request-status")).toHaveText("Approved", { timeout: 30_000 });
  await expect(requests).toContainText("ZZ enjoy");
  // sent again: the workflow's own rule answers, and nothing is made twice
  await mine.getByTestId("my-forms-list").getByTestId("my-forms-item").filter({ hasText: name }).getByRole("button").click();
  await form.locator("[data-field=x_leave_from] input").fill(day(11));
  await form.locator("[data-field=x_leave_to] input").fill(day(12));
  await form.locator("[data-field=x_leave_reason]").getByRole("combobox").click(); await mine.getByRole("option", { name: "Travel", exact: true }).click();
  await form.getByTestId("my-form-send").click();
  await expect(form.getByTestId("my-form-error")).toContainText("You already asked for leave on some of these days.", { timeout: 30_000 });
  expect(leave().split("|")[0]).toBe("1");
  await context.close();

  // Studio: the answer with its reference and the workflow's status; the Forms table by audience
  await page.goto(`/admin/studio?s=forms&open=${item}`);
  await drawer.getByTestId("studio-tab-responses").click();
  const row = drawer.getByTestId("fill-in-row");
  await expect(row.getByTestId("fill-in-row-reference")).toHaveText(/F\d\d-\d{6}/, { timeout: 30_000 });
  await expect(row.getByTestId("fill-in-row-state")).toContainText("Approved");
  await expect(row.getByTestId("fill-in-row-state")).toContainText("read from its workflow");
  await expect(row.getByTestId("fill-in-row-status")).toHaveCount(0);  // not processed twice
  await page.goto("/admin/studio?s=forms");
  const listed = page.getByTestId("studio-row").filter({ hasText: name });
  await expect(listed.getByTestId("studio-row-department")).toHaveText("No department · Students", { timeout: 30_000 });
  await expect(listed.getByTestId("studio-row-connected")).toContainText("Workspace: Students");
  await expect(listed.getByTestId("studio-row-connected")).toContainText("sends a leave of absence request");
  await expect(listed.getByTestId("studio-row-missing")).toContainText("no department");
  await page.getByTestId("studio-audience-staff").click();
  await expect(listed).toHaveCount(0);
  await page.getByTestId("studio-audience-student").click();
  await expect(listed).toHaveCount(1);
  await page.getByTestId("studio-department-filter").selectOption("none");  // FORMS-TIDY: the department filter, no grouping box
  await expect(listed).toHaveCount(1);
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/studio-forms-organised.png` });
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: the next test starts with no form open
});

test("POLICY-LINK: a Compliance policy is linked to its Document Studio policy, shows that version, and Studio shows its owner and next review", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = await createAdmin("policy-link");
  const client = await signedInClient(admin.email);
  const tag = person("wf-pl").local.slice(-6), title = `ZZ Linked policy ${tag}`;
  const create = async (kind: string, name: string, content: Record<string, unknown>) => {
    const r = await client.rpc("studio", { p_action: "create", p_args: { kind, name, content } }); expect(r.error?.message ?? "").toBe(""); const id = (r.data as { item: string }).item;
    for (const action of ["submit", "approve"]) expect((await client.rpc("studio", { p_action: action, p_args: { item: id } })).error?.message ?? "").toBe("");
    return id;
  };
  // a policy is published on a letterhead
  const footer = await create("footer", `ZZ Link footer ${tag}`, { html: "<p>ZZ link footer</p>" });
  const lh = await create("letterhead", `ZZ Link letterhead ${tag}`, { page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } }, footer: { item: footer, version: sql(`select public.studio_latest_published('${footer}')`), mode: "follow" } });
  const item = await create("policy", title, { html: "<h2>ZZ purpose</h2><p>ZZ wording.</p>", parts: [{ role: "letterhead", item: lh, version: sql(`select public.studio_latest_published('${lh}')`), mode: "follow" }] });
  const number = sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_current_version('${item}')`);
  const saved = await client.rpc("compliance_policy_save", { p: { title, area: "", ownerUser: null, ownerName: "Zz Owner", reviewMonths: 12, websiteUrl: "", standards: [] } });
  expect(saved.error?.message ?? "").toBe(""); const policy = String(saved.data);
  const slug = sql(`select slug from public.compliance_policies where id = '${policy}'`), before = sql(`select count(*) from public.studio_versions where item_id = '${item}'`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/compliance?tab=policies");
  const row = page.getByTestId(`policy-row-${slug}`);
  await expect(row.getByTestId("policy-row-studio")).toHaveText("Not linked", { timeout: 40_000 });
  await row.click();
  const link = page.getByTestId("policy-studio");
  await expect(link.getByTestId("policy-studio-none")).toBeVisible({ timeout: 30_000 });
  await expect(link.getByTestId("policy-studio-link")).toBeDisabled();  // choose the policy first
  await link.getByTestId("policy-studio-pick").selectOption(item);
  await link.getByTestId("policy-studio-link").click();
  await expect(link.getByTestId("policy-studio-linked")).toContainText(`${title} in Document Studio, version ${number} in use`, { timeout: 30_000 });
  await expect(row.getByTestId("policy-row-studio")).toContainText(number);
  await expect(page.getByTestId("policy-history")).toContainText("Wording linked");
  expect(sql(`select count(*) from public.studio_versions where item_id = '${item}'`), "linking changes nothing in Studio").toBe(before);
  await shot(page, "policy-link");
  // Document Studio shows what the register knows
  await page.goto("/admin/studio?s=needed");
  const listed = page.getByTestId("studio-row").filter({ hasText: title });
  await expect(listed.getByTestId("studio-row-owner")).toHaveText("Zz Owner", { timeout: 40_000 });
  await expect(listed.getByTestId("studio-row-review")).toContainText(String(new Date().getFullYear() + 1));
  // unlinked with its reason
  await page.goto(`/admin/compliance?tab=policies`);
  await page.getByTestId(`policy-row-${slug}`).click();
  await expect(link.getByTestId("policy-studio-unlink")).toBeDisabled({ timeout: 30_000 });
  await link.getByTestId("policy-studio-unlink-why").fill("ZZ linked to the wrong policy");
  await link.getByTestId("policy-studio-unlink").click();
  await expect(link.getByTestId("policy-studio-none")).toBeVisible({ timeout: 30_000 });
  expect(sql(`select coalesce(studio_item_id::text, 'none') from public.compliance_policies where id = '${policy}'`)).toBe("none");
});

test("FORM-POLICIES-READ: a person reads the policy a form links, ticks it, and the answer keeps the version read", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = await createAdmin("studio-fpr");
  const client = await signedInClient(admin.email);
  const tag = person("wf-fpr").local.slice(-6), name = `ZZ Read form ${tag}`, policyName = `ZZ Read policy ${tag}`;
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: earlier runs
  const agency = wfAgency("form policies read");
  const studentId = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Fpr Student ${tag}', 'zz.fpr.student.${tag}@example.test') returning id`).split("\n")[0];
  const student = await wfPortalUser("fpr-student", agency, "student", studentId);
  const create = async (kind: string, title: string, content: Record<string, unknown>) => {
    const r = await client.rpc("studio", { p_action: "create", p_args: { kind, name: title, content } }); expect(r.error?.message ?? "").toBe(""); const id = (r.data as { item: string }).item;
    for (const action of ["submit", "approve"]) expect((await client.rpc("studio", { p_action: action, p_args: { item: id } })).error?.message ?? "").toBe("");
    return id;
  };
  const current = (id: string) => sql(`select public.studio_latest_published('${id}')`);
  const footer = await create("footer", `ZZ Fpr footer ${tag}`, { html: "<p>ZZ fpr footer</p>" });
  const lh = await create("letterhead", `ZZ Fpr letterhead ${tag}`, { page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } }, footer: { item: footer, version: current(footer), mode: "follow" } });
  const policy = await create("policy", policyName, { html: "<h2>ZZ what this form is under</h2><p>SLIT keeps your answer for seven years.</p>", parts: [{ role: "letterhead", item: lh, version: current(lh), mode: "follow" }] });
  const item = await create("form_template", name, { title: name, form_kind: "custom_form", form: { removed: [], changed: {}, added: [{ key: "x_zz_agree", label: "Do you agree?", type: "yes_no", required: true, step: "questions", by: "student" }] },
    blocks: [{ type: "part", part: { item: policy, version: current(policy), mode: "follow" } }], variables: [] });
  const pub = await client.rpc("studio_forms", { p_action: "publish", p_args: { item, audiences: ["student"] } }); expect(pub.error?.message ?? "").toBe("");
  // the exact policy version the published form links
  const policyNumber = sql(`select format('%s.%s.%s.%s', pv.major, pv.minor, pv.patch, pv.revision) from public.studio_form_live l join public.studio_versions fv on fv.id = l.version_id join public.studio_versions pv on pv.id::text = fv.content #>> '{blocks,0,part,version}' where l.item_id = '${item}'`);
  await signInThroughTheForm(page, student.email);
  await page.getByTestId("privacy-notice").getByRole("button").click({ timeout: 60_000 });
  await page.getByTestId("my-forms-open").click();
  const form = page.getByTestId("my-form");
  await expect(form.getByTestId("my-form-policies")).toContainText(`${policyName} version ${policyNumber}`, { timeout: 30_000 });
  await form.getByTestId("my-form-policies").locator("summary").click();
  await expect(form.getByTestId("my-form-policies")).toContainText("SLIT keeps your answer for seven years.");
  await form.getByRole("radio", { name: "Yes" }).check();
  await form.getByTestId("my-form-send").click();
  await expect(form.getByTestId("my-form-error")).toContainText("Tick that you have read the policies of this form.");
  expect(sql(`select count(*) from public.studio_form_responses where item_id = '${item}'`)).toBe("0");
  await form.getByTestId("my-form-read").check();
  await shot(page, "form-policies-read");
  await form.getByTestId("my-form-send").click();
  await expect(page.getByTestId("my-forms-bar")).toContainText("was sent", { timeout: 30_000 });
  expect(sql(`select (policies #>> '{0,name}') || '|' || (policies #>> '{0,number}') || '|' || (policies_read_at is not null)::text from public.studio_form_responses where item_id = '${item}'`)).toBe(`${policyName}|${policyNumber}|true`);
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: the next test starts with no form open
});

test("FORM-WORDING-SHOWN: a person sees the form's wording, signs under its declaration last, and the Admin opens the answers from the Forms table", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = await createAdmin("studio-fws");
  const client = await signedInClient(admin.email);
  const tag = person("wf-fws").local.slice(-6), name = `ZZ Wording form ${tag}`;
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: earlier runs
  const agency = wfAgency("form wording shown");
  const studentId = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Fws Student ${tag}', 'zz.fws.student.${tag}@example.test') returning id`).split("\n")[0];
  const student = await wfPortalUser("fws-student", agency, "student", studentId);
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "form_template", name, content: { title: name, form_kind: "custom_form", variables: [],
    blocks: [{ type: "text", html: "<h3>ZZ before you start</h3><p>This form takes two minutes.</p>" }],
    form: { removed: [], changed: {}, added: [{ key: "x_zz_sign", label: "Your signature", type: "signature", required: true, step: "questions", by: "student", help: "Declaration\n- I declare the answers are true\n- I understand SLIT keeps them" },
      { key: "x_zz_ok", label: "Are you ready?", type: "yes_no", required: true, step: "questions", by: "student" }] } } } });
  expect(made.error?.message ?? "").toBe(""); const item = (made.data as { item: string }).item;
  for (const action of ["submit", "approve"]) expect((await client.rpc("studio", { p_action: action, p_args: { item } })).error?.message ?? "").toBe("");
  expect((await client.rpc("studio_forms", { p_action: "publish", p_args: { item, audiences: ["student"] } })).error?.message ?? "").toBe("");
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }), mine = await context.newPage();
  await signInThroughTheForm(mine, student.email);
  await mine.getByTestId("privacy-notice").getByRole("button").click({ timeout: 60_000 });
  await mine.getByTestId("my-forms-open").click();
  const form = mine.getByTestId("my-form");
  await expect(form.getByTestId("my-form-intro")).toContainText("ZZ before you start", { timeout: 30_000 });
  await expect(form.getByTestId("my-form-intro")).toContainText("This form takes two minutes.");
  // the signature comes last, under the statements of its declaration, although it is the form's first question
  const declaration = form.getByTestId("my-form-declaration");
  await expect(declaration.locator("li")).toHaveText(["I declare the answers are true", "I understand SLIT keeps them"]);
  expect(await form.evaluate((el) => { const q = el.querySelector("[data-field=x_zz_ok]"), d = el.querySelector("[data-testid=my-form-declaration]"); return Boolean(q && d && (q.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING)); }), "the question is above the declaration").toBe(true);
  await form.getByRole("radio", { name: "Yes" }).check();
  await form.getByTestId("my-form-send").click();
  await expect(form.getByTestId("my-form-error")).toBeVisible();  // the signature is required
  await declaration.getByTestId("added-x_zz_sign-pad-typed").first().click();
  await declaration.getByTestId("added-x_zz_sign-pad-name").fill("Zz Fws Student");
  await mine.waitForTimeout(800);  // the typed name becomes the signature picture a moment after typing
  await shot(mine, "form-wording-shown");
  await form.getByTestId("my-form-send").click();
  await expect(mine.getByTestId("my-forms-bar")).toContainText("was sent", { timeout: 30_000 });
  await context.close();
  // the Admin opens the answers from the Forms table
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=forms");
  const row = page.getByTestId("studio-row").filter({ hasText: name });
  await expect(row.getByTestId("studio-row-answers")).toHaveText("1 answer", { timeout: 40_000 });
  await row.getByTestId("studio-row-answers").click();
  const answers = page.getByTestId("studio-answers");
  await expect(answers.getByTestId("fill-in-total")).toHaveText("1", { timeout: 30_000 });
  await expect(answers.getByTestId("fill-in-row")).toContainText("E2E fws-student");
  await expect(answers.getByTestId("fill-in-row-signature")).toBeVisible();
  await expect(page).toHaveURL(/s=forms/);  // still on the Forms table
  sql("update public.studio_form_live set open = false, closed_at = now() where open and item_id in (select id from public.studio_items where name like 'ZZ %')");  // lab only: the next test starts with no form open
});

// WEBSITE-REBUILD stage 1 (owner 2027-01-02): the safety net before the public website is rebuilt. Every public address a visitor
// can reach from the menu must open with the site's frame around it and no failure screen, whatever its content is.
test("WEBSITE-SAFETY-NET: every public website address opens inside the site, and an unknown address says so", async ({ page }) => {
  test.setTimeout(240_000);
  const slug = sql(`select coalesce((select slug from public.cms_courses where status = 'Published' and archived_at is null order by display_order nulls last, code limit 1), '')`);
  const paths = ["/", "/about-us", "/information", "/student-visa", "/oshc", "/our-courses", "/forms-policies", "/privacy-policy", "/agents", "/become-an-agent", "/careers", "/contact", "/enroll-now"];
  if (slug) paths.push(`/courses/${slug}`);
  const failed: string[] = [];
  page.on("pageerror", (e) => failed.push(`script error: ${e.message}`));
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator("main"), `${path}: the page body`).toBeVisible({ timeout: 40_000 });
    await expect(page.locator("footer"), `${path}: the site footer`).toBeVisible();
    await expect(page.getByRole("button", { name: /retry/i }), `${path}: no failure screen`).toHaveCount(0);
    expect(new URL(page.url()).pathname, `${path}: the address stays as typed`).toBe(path);
    expect((await page.title()).trim().length, `${path}: a page title`).toBeGreaterThan(0);
  }
  // the pages a visitor reaches without the site frame still open
  for (const path of ["/login", "/forgot-password", "/enquire", "/verify"]) {
    await page.goto(path);
    await expect(page.locator("body"), path).not.toBeEmpty();
    await expect(page.getByRole("button", { name: /retry/i }), `${path}: no failure screen`).toHaveCount(0);
  }
  await page.goto("/zz-no-such-page");
  await expect(page.locator("main")).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("main")).toContainText(/not found|404/i);
  expect(failed, "no script error on any public page").toEqual([]);
});

test("COMPLIANCE-VALUES: an Admin changes a compliance value on Compliance › Rules, a looser one is refused, and the default comes back", async ({ page }) => {
  test.setTimeout(120_000);
  const admin = await createAdmin("compliance-values");
  sql(`update public.compliance_settings set value = default_value, needs_verification = true where key = 'complaints.start_working_days'`);  // lab only: earlier runs
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/compliance?tab=rules");
  await expect(page.getByTestId("values-table")).toBeVisible({ timeout: 40_000 });
  const row = page.getByTestId("value-row-complaints.start_working_days");
  await expect(row).toContainText("Start assessing a complaint or appeal within");
  await expect(row).toContainText("At most 10 working days by law");
  await expect(row).toContainText("National Code 2018, Standard 10");
  await expect(row).toContainText("To verify");
  // COMPLIANCE-VALUES-WIRED: a value says what uses it; one nothing uses yet says so
  await expect(page.getByTestId("value-used-complaints.start_working_days")).toContainText("The due date of every complaint and appeal");
  await expect(page.getByTestId("value-unused-avetmiss.release")).toHaveText("Not used by any check yet");
  await expect(page.getByTestId("value-row-cricos.prisms_report_days")).toContainText("At most 14 days by law");
  await expect(page.getByTestId("value-row-avetmiss.submission_due")).toContainText("02-28");
  await page.getByTestId("value-open-complaints.start_working_days").click();
  await expect(page.getByTestId("value-drawer")).toBeVisible();
  await expect(page).toHaveURL(/open=value(:|%3A)complaints\.start_working_days/);   // a drawer over the screen, kept in the address
  await expect(page.getByTestId("value-default")).toHaveText("10 working days");
  await page.getByTestId("value-input").fill("15");
  await expect(page.getByTestId("value-problem")).toContainText("at most 10 working days");
  await expect(page.getByTestId("value-save")).toBeDisabled();
  await page.getByTestId("value-input").fill("5");
  await page.getByTestId("value-save").click();
  await expect(page.getByTestId("value-done")).toContainText("Saved");
  expect(sql(`select value #>> '{}' from public.compliance_settings where key = 'complaints.start_working_days'`)).toBe("5");
  await expect(page.getByTestId("value-now-complaints.start_working_days")).toContainText("5 working days");   // the table behind the drawer shows it, in place
  await expect(page.getByTestId("value-now-complaints.start_working_days")).toContainText("Changed");
  await page.getByTestId("value-reset").click();
  await expect(page.getByTestId("value-done")).toContainText("The default is back");
  expect(sql(`select value #>> '{}' from public.compliance_settings where key = 'complaints.start_working_days'`)).toBe("10");
  await page.getByTestId("value-verify").click();
  await expect(page.getByTestId("value-done")).toContainText("Marked as verified");
  expect(sql(`select needs_verification::text || '|' || (verified_by is not null)::text from public.compliance_settings where key = 'complaints.start_working_days'`)).toBe("false|true");
  await expect(page.getByTestId("rules-table")).toBeVisible();   // the five gate rules are still on the tab
  // COMPLIANCE-VALUES-TABLE: the policy that depends on a value, Delete greyed with its reason, delete and put back
  await page.keyboard.press("Escape");
  sql(`insert into public.compliance_policies(slug, title, area, review_months) values ('zz-e2e-values-policy', 'ZZ e2e values policy', 'cricos', 12) on conflict (slug) do nothing`);
  sql(`delete from public.compliance_setting_policies where setting_key = 'cricos.transfer_release_working_days'; update public.compliance_settings set removed_at = null where key = 'cricos.transfer_release_working_days'`);
  await page.goto("/admin/compliance?tab=rules");
  await expect(page.getByTestId("value-delete-complaints.start_working_days")).toBeDisabled({ timeout: 40_000 });
  await expect(page.getByTestId("value-delete-why-complaints.start_working_days")).toContainText("The law sets this number");
  await page.getByTestId("value-open-cricos.transfer_release_working_days").click();
  await page.getByTestId("value-policy-pick").selectOption({ label: "ZZ e2e values policy" });
  await page.getByTestId("value-policy-link").click();
  await expect(page.getByTestId("value-done")).toContainText("The policy is linked");
  await expect(page.getByTestId("value-policies-cricos.transfer_release_working_days")).toContainText("ZZ e2e values policy");   // in the table behind, in place
  await expect(page.getByTestId("value-delete-why-cricos.transfer_release_working_days")).toContainText("1 policy depends on it");
  await page.getByTestId("value-policy-remove").click();
  await expect(page.getByTestId("value-policies-none")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("value-delete-cricos.transfer_release_working_days").click();
  await expect(page.getByTestId("value-delete-drawer")).toBeVisible();
  await page.getByTestId("value-delete-confirm").click();
  await expect(page.getByTestId("values-removed")).toContainText("Decide a transfer release request within");
  await expect(page.getByTestId("value-row-cricos.transfer_release_working_days")).toHaveCount(0);
  await page.getByTestId("value-restore-cricos.transfer_release_working_days").click();
  await expect(page.getByTestId("value-row-cricos.transfer_release_working_days")).toBeVisible();
  // a linked policy opens its own record
  sql(`insert into public.compliance_setting_policies(setting_key, policy_id) select 'cricos.transfer_release_working_days', id from public.compliance_policies where slug = 'zz-e2e-values-policy' on conflict do nothing`);
  await page.goto("/admin/compliance?tab=rules");
  await page.getByTestId("value-policies-cricos.transfer_release_working_days").getByRole("button", { name: "ZZ e2e values policy" }).click();
  await expect(page).toHaveURL(/tab=policies/); await expect(page).toHaveURL(/open=policy(:|%3A)/);
  await expect(page.getByTestId("policy-drawer")).toBeVisible({ timeout: 20_000 });
  sql(`delete from public.compliance_setting_policies where setting_key = 'cricos.transfer_release_working_days'`);
  await expect(page.locator('a[href*="tab=rules"]').filter({ hasText: "Rules" }).first()).toBeAttached();   // COMPLIANCE-RULES-MENU: the left menu link
  // COMPLIANCE-NO-MISS: the Overview counts from the server and shows the new course progress check
  await page.goto("/admin/compliance");
  await expect(page.getByTestId("compliance-tiles")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("needs-action")).toContainText("Provider details held by ASQA and CRICOS are accurate and complete", { timeout: 40_000 });   // the checks have loaded
  await expect(page.getByText("Could not be checked")).toHaveCount(0);   // every count was read
});

test("POLICY-READY: Create policy makes the draft at once from its prepared wording, without the AI", async ({ page }) => {
  test.setTimeout(120_000);
  const admin = await createAdmin("policy-ready");
  const name = "Workshop Safety Policy";
  sql(`update public.studio_items set name = 'ZZ earlier run ' || left(id::text, 8) where kind = 'policy' and (name = '${name}' or name like 'Workshop Safety Policy (earlier run%')`);  // lab only: earlier runs (the catalogue finds a policy by a word of its name)
  let asked = 0;
  await page.route("**/functions/v1/document-signing**", async (route) => {
    const raw = route.request().postData() ?? "";
    // VARIABLES-AI: the AI's answer about which rules the policy relies on is a fixed one here (no live AI in tests)
    if (raw.startsWith("{") && (JSON.parse(raw) as { action?: string; ask?: string }).action === "studio_write" && (JSON.parse(raw) as { ask?: string }).ask?.startsWith("Which of these rule values"))
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ options: [{ name: "Rules", html: "<ul><li>privacy.request_days</li><li>not.a.rule</li></ul>" }] }) });
    if (raw.startsWith("{") && (JSON.parse(raw) as { action?: string }).action === "studio_write") { asked += 1; return route.abort(); }
    return route.continue();
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=needed");
  const row = page.getByTestId("policy-needed-row").filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: 40_000 });
  const started = Date.now();
  await row.getByTestId("policy-make").click();
  // VARIABLES-AI (owner 2027-01-02): the AI is asked which rules the policy relies on; the person changes them; then it is created
  await expect(page.getByTestId("policy-ask-drawer")).toBeVisible();
  await expect(page.getByTestId("policy-ask-note")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("policy-rule-on"), "the rule the AI named is ticked").toContainText("30 days after the request");
  await expect(page.getByTestId("policy-rule-picker"), "no variable text is shown").not.toContainText("{{");
  await page.getByTestId("policy-rule-more").click();
  await page.getByTestId("policy-rule-complaints.start_working_days").check();
  await page.getByTestId("policy-rule-complaints.start_working_days").uncheck();
  await page.getByTestId("policy-ask-write").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 20_000 });
  expect(Date.now() - started, "made at once").toBeLessThan(20_000);
  expect(asked, "the AI was not asked to write the policy").toBe(0);
  const made = sql(`select coalesce(i.department, '') || '|' || (select count(*) from public.studio_versions v where v.item_id = i.id and v.state = 'published') || '|' || left(coalesce(i.working_content ->> 'html', (select v.content ->> 'html' from public.studio_versions v where v.item_id = i.id order by v.created_at desc limit 1)), 52)
    from public.studio_items i where i.kind = 'policy' and i.name = '${name}'`);
  expect(made).toBe("Health and Safety|0|<h2>Workshop Safety Policy</h2>\n\n<h3>1. Purpose</h3>");  // a draft in its department, nothing published
  const html = sql(`select coalesce(i.working_content ->> 'html', (select v.content ->> 'html' from public.studio_versions v where v.item_id = i.id order by v.created_at desc limit 1)) from public.studio_items i where i.kind = 'policy' and i.name = '${name}'`);
  for (const h of ["4. Policy", "5. Procedure", "9. Records Kept", "10. Review", "{{organisation_name}}", "Version {{document.version}}"]) expect(html).toContain(h);
  expect(html, "the chosen rule is stated as a variable").toContain("{{compliance_privacy_request_days}}");
  expect(sql(`select string_agg(r.setting_key || ':' || r.chosen || ':' || r.in_text, ',') from public.studio_item_rules r join public.studio_items i on i.id = r.item_id where i.name = '${name}'`)).toBe("privacy.request_days:true:true");
});

test("WIZARD-FRAMEWORK: the document wizard keeps its answers, shows the inherited look, and ends with a draft", async ({ page }) => {
  const admin = await createAdmin("studio-wizard");
  const tag = Date.now().toString(36);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=documents");
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("wizard:")) localStorage.removeItem(k); });
  await page.getByTestId("studio-new").click(); await page.getByTestId("studio-new-wizard").click();
  const wizard = page.getByTestId("wizard");
  await expect(wizard.getByTestId("wizard-next")).toBeDisabled();
  await expect(wizard.getByTestId("wizard-needs")).toHaveText("Pick who it is for");
  await wizard.getByTestId("wizard-who").getByRole("button", { name: "A student" }).click();
  await wizard.getByTestId("wizard-next").click();
  await wizard.getByTestId("wizard-name").fill(`ZZ Wizard letter ${tag}`);
  // closed and opened again: the answers are back
  await page.getByTestId("document-wizard").getByRole("button", { name: "Close (your answers are kept)" }).click();
  await page.getByTestId("studio-new").click(); await page.getByTestId("studio-new-wizard").click();
  await expect(wizard.getByTestId("wizard-resumed")).toBeVisible();
  if (await wizard.getByTestId("wizard-who").isVisible()) await wizard.getByTestId("wizard-next").click();
  await expect(wizard.getByTestId("wizard-name")).toHaveValue(`ZZ Wizard letter ${tag}`);
  await wizard.getByTestId("wizard-next").click();
  await expect(wizard.getByTestId("wizard-letterhead-step")).toBeVisible();
  await wizard.getByTestId("wizard-next").click();
  // Logi needs an instruction; a blank page does not
  await expect(wizard.getByTestId("wizard-finish")).toBeDisabled();
  await wizard.getByTestId("wizard-how-blank").click();
  await shot(page, "studio-wizard");
  await wizard.getByTestId("wizard-finish").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 30_000 });
  const item = sql(`select id from public.studio_items where name = 'ZZ Wizard letter ${tag}'`);
  expect(sql(`select (checked_out_by is not null) from public.studio_items where id = '${item}'`)).toBe("t");
  expect(sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'published'`)).toBe("0");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("wizard:")).length), "the kept answers are cleared once the draft is made").toBe(0);
  const client = await signedInClient(admin.email);
  // STUDIO-FINISH: the condition tester shows which sections print, and variables read as chips
  const doc = await client.rpc("studio", { p_action: "create", p_args: { kind: "document_template", name: `ZZ Condition doc ${tag}`, content: { title: "ZZ", variables: [
    { id: "v_int", key: "is_international", label: "International student", type: "boolean", source: { kind: "manual" }, required: false, missing: "blank" }],
    blocks: [{ type: "text", html: "<p>Always here</p>" }, { type: "text", html: "<p>Visa section for {{is_international}}</p>", when: { var: "v_int", op: "true" }, label: "Visa section" }] } } });
  expect(doc.error).toBeNull();
  await page.goto(`/admin/studio?s=documents&open=${(doc.data as { item: string }).item}`);
  await page.getByTestId("studio-condition-test-open").click();
  await expect(page.getByTestId("condition-result").nth(1)).toContainText("Left out");
  await page.getByTestId("condition-value-is_international").selectOption("true");
  await expect(page.getByTestId("condition-result").nth(1)).toContainText("Prints");
  await expect(page.getByTestId("condition-result").nth(0)).toContainText("Always prints");
});

test("STUDIO-SIMPLE-FLOW: Edit then Save and publish puts a change in use in one step and updates what includes it; an unchanged save is refused; New makes the next version", async ({ page }) => {
  const admin = await createAdmin("studio-simple");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const rpc = async (action: string, args: Record<string, unknown>) => { const r = await client.rpc("studio", { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const num = (item: string) => sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_latest_published('${item}')`);
  const part = (item: string) => ({ item, version: sql(`select public.studio_latest_published('${item}')`), mode: "follow" });
  const f = (await rpc("create", { kind: "clause", name: `ZZ Simple clause ${tag}`, content: { html: "<p>First</p>" } })).item;
  await rpc("submit", { item: f }); await rpc("approve", { item: f });
  const doc = (await rpc("create", { kind: "document_template", name: `ZZ Simple letter ${tag}`, content: { title: "ZZ", variables: [], blocks: [{ type: "text", html: "<p>Dear student</p>" }, { type: "part", part: part(f) }] } })).item;
  await rpc("submit", { item: doc }); await rpc("approve", { item: doc });
  // a clause takes the next free first digit of its kind; the letter that includes it moves its second digit
  const first = (item: string) => Number(num(item).split(".")[0]); const letter = num(doc).split(".")[0];
  let was = first(f);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/studio?s=clauses&open=${f}`);
  await expect(page.getByTestId("studio-checkout")).toHaveText("Edit");
  await page.getByTestId("studio-item-help").locator("summary").click();
  await expect(page.getByTestId("studio-item-help")).toContainText("The version in use changes only when you publish");
  await page.getByTestId("studio-checkout").click();
  const type = async (words: string) => { await page.getByTestId("studio-item").locator('[contenteditable="true"]').first().click(); await page.keyboard.press("End"); await page.keyboard.type(words); };
  // the save bar stays at the bottom of the drawer; it needs to know what changed
  const bar = page.getByTestId("studio-save-bar");
  await expect(bar.getByTestId("studio-publish-now")).toBeDisabled();
  await type(" and second");
  // unsaved words stay when the page loads its data again
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.dispatchEvent(new CustomEvent("skyline:data-changed")); });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("studio-item").locator('[contenteditable="true"]').first()).toContainText("and second");
  await bar.getByTestId("studio-checkin-note").fill("New wording");
  await bar.getByTestId("studio-publish-now").click();
  await expect.poll(() => first(f), { timeout: 30_000 }).toBeGreaterThan(was);
  await expect.poll(() => num(doc), { timeout: 30_000 }).toBe(`${letter}.1.0.0`);  // what includes it moved in the same click
  await expect(page.getByTestId("studio-save-bar")).toHaveCount(0);
  // Save as a draft keeps it out of use; Publish the draft then puts it in use
  was = first(f);
  await page.getByTestId("studio-checkout").click();
  await type(" and third");
  await bar.getByTestId("studio-checkin-note").fill("Draft only");
  await bar.getByTestId("studio-checkin").click();
  await expect(page.getByTestId("studio-draft-waiting")).toContainText("Draft only");
  expect(first(f)).toBe(was);
  await page.getByTestId("studio-publish-draft").click();
  await expect.poll(() => first(f), { timeout: 30_000 }).toBeGreaterThan(was);
  await expect.poll(() => num(doc), { timeout: 30_000 }).toBe(`${letter}.2.0.0`);
  // a version that changes nothing is not made
  await rpc("checkout", { item: f });
  const versions = () => sql(`select count(*) from public.studio_versions where item_id = '${f}' and state = 'published'`); const count = versions();
  await client.rpc("studio", { p_action: "checkin", p_args: { item: f, note: "nothing changed", content: JSON.parse(sql(`select content from public.studio_versions where id = public.studio_latest_published('${f}')`)) } });
  await client.rpc("studio", { p_action: "submit", p_args: { item: f } }); await client.rpc("studio", { p_action: "approve", p_args: { item: f } });
  expect(versions(), "no version when nothing changed").toBe(count);
});

test("STUDIO-RELIES-ON: a policy relies on another policy; a circle is refused; when the other changes it needs review and is confirmed by a person", async ({ page }) => {
  const admin = await createAdmin("studio-relies");
  const client = await signedInClient(admin.email);
  await letterheadInUse(client);
  const tag = Date.now().toString(36);
  const rpc = async (fn: string, action: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const make = async (name: string) => { const item = (await rpc("studio", "create", { kind: "policy", name, content: { html: `<p>${name}</p>` } })).item; await rpc("studio", "submit", { item }); await rpc("studio", "approve", { item }); return item; };
  const refund = await make(`ZZ Refund policy ${tag}`);
  const fees = await make(`ZZ Fees policy ${tag}`);
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // the Fees policy relies on the Refund policy
  await page.goto("/admin/studio?s=policies");  // a policy is edited from its row
  await page.getByTestId("studio-row").filter({ hasText: `ZZ Fees policy ${tag}` }).getByTestId("studio-row-edit").click();
  await page.getByTestId("studio-relies-add").selectOption(refund);
  await page.getByTestId("studio-relies-row").locator("select").selectOption("rely");  // needs review when it changes; nothing prints
  await expect(page.getByTestId("studio-relies-row")).toContainText(`ZZ Refund policy ${tag}`);
  await page.getByTestId("studio-checkin-note").fill("Relies on the refund policy");
  await page.getByTestId("studio-checkin").click();
  await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${fees}' and state = 'draft' and content -> 'parts' @> '[{"role":"relies_on"}]'`)).toBe("1");
  await rpc("studio", "submit", { item: fees }); await rpc("studio", "approve", { item: fees });
  expect(sql(`select l.role || ':' || l.mode from public.studio_links l where l.role = 'relies_on' and l.parent_version_id = public.studio_latest_published('${fees}')`)).toBe("relies_on:follow");
  // a circle is refused in plain words
  await page.goto("/admin/studio?s=policies");  // a policy is edited from its row
  await page.getByTestId("studio-row").filter({ hasText: `ZZ Refund policy ${tag}` }).getByTestId("studio-row-edit").click();
  await page.getByTestId("studio-relies-add").selectOption(fees);
  await page.getByTestId("studio-relies-row").locator("select").selectOption("rely");
  await page.getByTestId("studio-checkin-note").fill("circle");
  await page.getByTestId("studio-checkin").click();
  await expect(page.getByText("A component cannot link one that already uses it.")).toBeVisible();
  await page.getByTestId("studio-relies-remove").click();
  // STUDIO-NEEDS-REVIEW: the Refund policy changes; the Fees policy relying on it is NOT updated, it is flagged for review
  const words = page.getByRole("dialog").last().locator('[contenteditable="true"]').first();
  await words.click(); await page.keyboard.press("End"); await page.keyboard.type(" Refunds take ten days.");
  await page.getByTestId("studio-checkin-note").fill("New refund wording");
  await page.getByTestId("studio-checkin").click();
  await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${refund}' and state = 'draft' and change_note = 'New refund wording'`)).toBe("1");
  await rpc("studio", "submit", { item: refund });
  await page.goto(`/admin/studio?s=policies&open=${refund}`);
  await expect(page.getByTestId("studio-cascade")).toContainText("Needs review");
  await page.getByTestId("studio-approve").click();
  await expect.poll(() => sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_latest_published('${refund}')`), { timeout: 30_000 }).toBe("1.0.1.0");  // STUDIO-POLICY-VERSIONS: changed wording is the third digit
  expect(sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_latest_published('${fees}')`), "the relying policy keeps its version").toBe("1.0.1.0");
  // it is marked on the list
  await page.goto("/admin/studio?s=policies");
  await expect(page.getByTestId("studio-row").filter({ hasText: `ZZ Fees policy ${tag}` }).getByTestId("studio-row-status")).toHaveText("Needs review");
  await expect(page.getByTestId("studio-row").filter({ hasText: `ZZ Refund policy ${tag}` }).getByTestId("studio-row-status")).toHaveText("Published");
  // a person reads it and confirms: a new version with what it was reviewed against
  await page.goto(`/admin/studio?s=policies&open=${fees}`);
  await expect(page.getByTestId("studio-needs-review")).toContainText("written against 1.0.0.0, now 1.0.1.0");
  await page.getByTestId("studio-review-confirm-note").fill("Read by compliance");
  await shot(page, "studio-needs-review");
  await page.getByTestId("studio-review-confirm").click();
  await expect.poll(() => sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) || '|' || change_note from public.studio_versions where id = public.studio_latest_published('${fees}')`), { timeout: 30_000 })
    .toBe(`1.0.2.0|Reviewed against ZZ Refund policy ${tag} 1.0.1.0: still correct (Read by compliance)`);
  await expect(page.getByTestId("studio-needs-review")).toHaveCount(0);
  // the tree of the Refund policy shows the Fees policy above it
  await page.goto(`/admin/studio?s=policies&open=${refund}`);
  await page.getByTestId("studio-tab-used").click();
  await expect(page.getByTestId("studio-tree").getByTestId("studio-tree-up")).toContainText(`ZZ Fees policy ${tag}`);
});

test("CHANGE-LOG: one entry per change with what was updated with it and what stayed behind; the tree shows what an item is made of and where it is used", async ({ page }) => {
  const admin = await createAdmin("studio-changelog");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const rpc = async (fn: string, action: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const make = async (kind: string, name: string, content: Record<string, unknown>) => { const item = (await rpc("studio", "create", { kind, name, content })).item; await rpc("studio", "submit", { item }); await rpc("studio", "approve", { item }); return item; };
  const current = (item: string) => sql(`select public.studio_latest_published('${item}')`);
  const page0 = { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } };
  const f = await make("footer", `ZZ Log footer ${tag}`, { html: "<p>Footer one</p>" });
  const follows = await make("letterhead", `ZZ Log follows ${tag}`, { page: page0, footer: { item: f, version: current(f), mode: "follow" } });
  const fixed = await make("letterhead", `ZZ Log fixed ${tag}`, { page: page0, footer: { item: f, version: current(f), mode: "pin" } });
  // the footer changes; the letterhead that follows it is updated in the same approval, the fixed one stays
  await rpc("studio", "checkout", { item: f });
  await rpc("studio", "checkin", { item: f, note: "New address in the footer", content: { html: "<p>Footer two</p>" } });
  await rpc("studio", "submit", { item: f }); await rpc("studio", "approve", { item: f });
  const set = (await rpc("studio_rel", "prepare", { item: f, note: "" })).set;
  await rpc("studio_rel", "approve", { set });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=changes");
  await page.getByTestId("change-log-search").fill(`ZZ Log footer ${tag}`);
  const entry = page.getByTestId("change-log-entry").filter({ hasText: "New address in the footer" });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("2.0.0.0");
  await expect(entry.getByTestId("change-log-updated")).toContainText(`ZZ Log follows ${tag}`);
  await expect(entry.getByTestId("change-log-updated")).toContainText("1.0.0.0 → 1.1.0.0");
  await expect(entry.getByTestId("change-log-behind")).toContainText(`ZZ Log fixed ${tag}`);
  await expect(entry.getByTestId("change-log-behind")).toContainText("fixed to that version on purpose");
  // the letterhead's own entry is not listed separately: it is under the change that caused it
  await page.getByTestId("change-log-search").fill(`ZZ Log follows ${tag}`);
  await expect(page.getByTestId("change-log-entry").filter({ hasText: "first published" })).toHaveCount(1);
  await page.getByTestId("change-log-search").fill("zz-nothing-like-this");
  await expect(page.getByTestId("change-log-empty")).toHaveText("Nothing matches.");
  await shot(page, "studio-change-log");
  // the tree: the letterhead is made of the footer (changed last); the footer is used in both letterheads
  await page.goto(`/admin/studio?s=letterheads&open=${follows}`);
  await page.getByTestId("studio-tab-used").click();
  const tree = page.getByTestId("studio-tree");
  await expect(tree.getByTestId("studio-tree-down")).toContainText(`ZZ Log footer ${tag}`);
  await expect(tree.getByTestId("studio-tree-down")).toContainText("2.0.0.0");
  await page.goto(`/admin/studio?s=footers&open=${f}`);
  await page.getByTestId("studio-tab-used").click();
  await expect(page.getByTestId("studio-tree").getByTestId("studio-tree-up")).toHaveCount(2);
  await expect(page.getByTestId("studio-tree")).toContainText("fixed to an older version of this");
  expect(fixed).toBeTruthy();
});

test("TEMPLATE-WIZARDS: a variable is added step by step, and a section is made to follow a Business rule", async ({ page }) => {
  const admin = await createAdmin("studio-tplwiz");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "document_template", name: `ZZ Wizards ${tag}`, content: { title: "ZZ", variables: [], blocks: [{ type: "text", html: "<p>Always here</p>", label: "Opening" }, { type: "text", html: "<p>Sometimes here</p>", label: "Extra section" }] } } });
  expect(made.error).toBeNull();
  const item = (made.data as { item: string }).item;
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/studio?s=documents&open=${item}`);
  await page.getByTestId("studio-checkout").click();
  // 1. the variable wizard: a typed-in date the document cannot be made without
  await page.getByTestId("studio-variable-wizard").click();
  const w = page.getByTestId("wizard");
  await w.getByTestId("varwiz-from-manual").click();
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("wizard-next")).toBeDisabled();
  await w.getByTestId("varwiz-label").fill("Meeting date");
  await w.getByTestId("varwiz-type").selectOption("date");
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("varwiz-required")).toBeChecked();
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("varwiz-review")).toContainText("the document is not made without it");
  await w.getByTestId("varwiz-review").locator("input").uncheck();
  await w.getByTestId("wizard-finish").click();
  // 2. the condition wizard: the second section prints only while a Business rule is on
  await page.getByTestId("studio-condition-wizard").click();
  await w.getByTestId("condwiz-section").nth(1).click();
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("condwiz-mode-rule").click();
  await expect(w.getByTestId("wizard-next")).toBeDisabled();
  await w.getByTestId("condwiz-rule").selectOption("rule.studio.compliance_review_required");
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("condwiz-review")).toContainText("prints only while the Business rule");
  await w.getByTestId("wizard-finish").click();
  await page.getByTestId("studio-checkin-note").fill("wizards");
  await page.getByTestId("studio-checkin").click();
  const draft = () => sql(`select content::text from public.studio_versions where item_id = '${item}' order by created_at desc limit 1`);
  await expect.poll(() => draft().includes("meeting_date")).toBe(true);
  const c = JSON.parse(draft()) as { variables: Array<{ id: string; key: string; type: string; required?: boolean; source: { kind: string; field?: string } }>; blocks: Array<{ when?: { var: string; op: string } }> };
  expect(c.variables.find((v) => v.key === "meeting_date")).toMatchObject({ type: "date", required: true, source: { kind: "manual" } });
  const ruleVar = c.variables.find((v) => v.source.field === "rule.studio.compliance_review_required")!;
  expect(c.blocks[1].when).toEqual({ var: ruleVar.id, op: "true" });
  expect(c.blocks[0].when).toBeUndefined();
});

test("NEW-VERSION-FIRST: New makes a separate footer; a change to an existing one is its next version, and approving it updates the letterhead that uses it", async ({ page }) => {
  const admin = await createAdmin("studio-nextver");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const rpc = async (action: string, args: Record<string, unknown>) => { const r = await client.rpc("studio", { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const item = (await rpc("create", { kind: "footer", name: `ZZ Next ${tag}`, content: { html: "<p>First footer</p>" } })).item;
  await rpc("submit", { item }); await rpc("approve", { item });
  // one footer is in use at a time (owner 2026-12-28): this one, so its change is approved like any other and moves what uses it
  sql("delete from public.studio_defaults where slot = 'footer'");  // lab only: earlier runs
  const made = await client.rpc("studio_rel", { p_action: "set_default", p_args: { item, level: "organisation" } }); expect(made.error?.message ?? "").toBe("");
  if ((made.data as { set?: string; ok?: boolean }).set && !(made.data as { ok?: boolean }).ok) await client.rpc("studio_rel", { p_action: "approve", p_args: { set: (made.data as { set: string }).set } });
  const lh = (await rpc("create", { kind: "letterhead", name: `ZZ Next letterhead ${tag}`, content: { page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } }, footer: { item, version: sql(`select public.studio_latest_published('${item}')`), mode: "follow" } } })).item;
  await rpc("submit", { item: lh }); await rpc("approve", { item: lh });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=footers");
  // New makes a separate footer (owner 2026-12-28, simpler wizards): the next-version choice is gone from it
  await page.getByTestId("studio-new").click();
  await page.getByTestId("studio-new-wizard").click();
  await expect(page.getByTestId("wizard")).toBeVisible();
  await expect(page.getByTestId("wizard").getByTestId("part-version-choice")).toHaveCount(0);
  await page.getByRole("button", { name: "Close (your answers are kept)" }).click();
  // an existing footer is changed with Edit, which saves its next version: no second item
  await rpc("checkout", { item });
  await rpc("checkin", { item, note: "New footer wording", content: { html: "<p>Second footer</p>" } });
  expect(sql(`select count(*) from public.studio_items where name like 'ZZ Next ${tag}%'`)).toBe("1");
  // approving it in the drawer also gives the letterhead that inherits it its own new version
  const number = (id: string) => sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_latest_published('${id}')`);
  const next = `${Number(number(item).split(".")[0]) + 1}.0.0.0`, [lhMajor, lhMinor] = number(lh).split(".").map(Number), lhCount = Number(sql(`select count(*) from public.studio_versions where item_id = '${lh}' and state = 'published'`));
  await rpc("submit", { item });
  await page.goto(`/admin/studio?s=footers&open=${item}`);
  await expect(page.getByTestId("studio-review-class")).toContainText(`${next} (its own change)`);
  await expect(page.getByTestId("studio-cascade").locator("input")).toBeChecked();
  await page.getByTestId("studio-approve").click();
  await expect.poll(() => number(item)).toBe(next);
  await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${lh}' and state = 'published'`), { timeout: 30_000 }).toBe(String(lhCount + 1));
  expect(sql(`select content #>> '{footer,version}' from public.studio_versions where id = public.studio_latest_published('${lh}')`)).toBe(sql(`select public.studio_latest_published('${item}')`));
  // STUDIO-LEVEL-VERSIONS: the letterhead uses the footer directly, so its second digit moved, and its version says why
  expect(sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) || '|' || change_note from public.studio_versions where id = public.studio_latest_published('${lh}')`)).toContain(`${lhMajor}.${lhMinor + 1}.0.0|Because ZZ Next ${tag} changed to ${next} (used directly)`);
  await page.goto(`/admin/studio?s=letterheads&open=${lh}`);
  await page.getByTestId("studio-tab-versions").click();
  await expect(page.getByTestId("studio-versions-legend")).toContainText("something it uses directly changed");
  await expect(page.getByTestId("studio-version-cause").first()).toBeVisible();
});

test("WIZARD-FLOWS: the change default, update and restore wizards review first, then approve everything together", async ({ page }) => {
  const admin = await createAdmin("studio-flows");
  const client = await signedInClient(admin.email);
  const tag = Date.now().toString(36);
  const rpc = async (fn: string, action: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const make = async (kind: string, name: string, content: Record<string, unknown>) => { const item = (await rpc("studio", "create", { kind, name, content })).item; await rpc("studio", "submit", { item }); await rpc("studio", "approve", { item }); return item; };
  const current = (item: string) => sql(`select public.studio_latest_published('${item}')`);
  const a = await make("footer", `ZZ Flow A ${tag}`, { html: "<p>Flow footer A, first wording</p>" });
  const b = await make("footer", `ZZ Flow B ${tag}`, { html: "<p>Flow footer B</p>" });
  sql("delete from public.studio_defaults where slot = 'footer'");  // lab only: earlier runs
  // footers, so the header defaults other tests use are left alone; letterheads from an earlier lab run may still inherit: approve that too
  const first = await rpc("studio_rel", "set_default", { item: a, level: "organisation" });
  if (first.set && !first.ok) await rpc("studio_rel", "approve", { set: first.set });
  const lh = await make("letterhead", `ZZ Flow letterhead ${tag}`, { page: { size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 } }, footer: { item: a, version: current(a), mode: "inherit" } });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // 1. Change a default (the Defaults tab is gone, owner 2026-12-28: it is done from the item): the effect is shown first, then the
  // letterhead that inherits the default footer moves in the same approval
  await page.goto(`/admin/studio?s=footers&open=${b}`);
  await page.getByTestId("studio-make-default").click();
  await page.getByTestId("studio-default-confirm").click();
  await expect.poll(() => sql("select string_agg(item_id::text, ',') from public.studio_defaults where slot = 'footer' and level = 'organisation'"), { timeout: 30_000 }).toBe(b);
  await expect.poll(() => sql(`select content #>> '{footer,item}' from public.studio_versions where id = public.studio_latest_published('${lh}')`), { timeout: 30_000, message: "the letterhead moved to the new default" }).toBe(b);
  const w = page.getByTestId("wizard");
  // 2. Update: the one footer in use moves its letterheads by itself (STUDIO-ONE-ENGINE), so the wizards are shown on a clause a document follows
  const c = await make("clause", `ZZ Flow clause ${tag}`, { html: "<p>Flow clause, first wording</p>" });
  // on the letterhead in use when there is one (a document on another letterhead is moved to it by itself, which would also bring the clause up to date)
  const inUseLh = sql("select item_id from public.studio_defaults where slot = 'letterhead' and level = 'organisation' limit 1") || lh;
  const d = await make("document_template", `ZZ Flow document ${tag}`, { title: "ZZ Flow", variables: [], letterhead: { item: inUseLh, version: current(inUseLh), mode: "follow" }, blocks: [{ type: "part", part: { item: c, version: current(c), mode: "follow" } }] });
  const used = () => sql(`select content #>> '{blocks,0,part,version}' from public.studio_versions where id = public.studio_latest_published('${d}')`);
  await rpc("studio", "checkout", { item: c, class: "patch" });
  await rpc("studio", "checkin", { item: c, note: "new wording", content: { html: "<p>Flow clause, new wording</p>" } });
  await rpc("studio", "submit", { item: c }); await rpc("studio", "approve", { item: c, class: "patch" });
  expect(used(), "the document waits for the update").not.toBe(current(c));
  await page.goto(`/admin/studio?s=clauses&open=${c}`);
  await page.getByTestId("studio-tab-used").click();
  await page.getByTestId("studio-update-guide").click();
  await expect(w.getByTestId("flow-update-change")).toContainText("connected item");
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("flow-plan-item").filter({ hasText: `ZZ Flow document ${tag}` })).toHaveCount(1);
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("wizard-finish").click();
  await expect.poll(used, { timeout: 30_000 }).toBe(current(c));
  // 3. Restore: the clause's first version comes back as a new draft, sent for approval; the version in use stays
  const inUse = current(c);
  await page.goto(`/admin/studio?s=clauses&open=${c}`);
  await page.getByTestId("studio-tab-versions").click();
  await page.getByTestId("studio-restore-guide").click();
  await expect(w.getByTestId("wizard-next")).toBeDisabled();
  // numbers are unique across clauses, so its first version is found by its own number
  const firstNumber = sql(`select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where item_id = '${c}' and state = 'published' order by created_at limit 1`);
  await w.getByTestId("flow-restore-versions").locator("li", { hasText: firstNumber }).getByTestId("flow-restore-pick").check();
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("flow-restore-compare")).toContainText("Flow clause, new wording");
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("flow-restore-impact")).toContainText(`ZZ Flow document ${tag}`);
  await w.getByTestId("wizard-next").click();
  await shot(page, "studio-restore-wizard");
  await w.getByTestId("wizard-finish").click();
  await expect.poll(() => sql(`select state || '|' || (content ->> 'html') from public.studio_versions where item_id = '${c}' order by created_at desc limit 1`)).toBe("in_review|<p>Flow clause, first wording</p>");
  expect(current(c), "the version in use is unchanged until the restored one is approved").toBe(inUse);
});

test("STUDIO-REMAINING: a Word file is imported with its details mapped, variables show as chips while editing, a translation is started, a header takes a brand kit", async ({ page }) => {
  const admin = await createAdmin("studio-remaining");
  const tag = Date.now().toString(36);
  const { zipSync, strToU8 } = await import("fflate");
  const r = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const docx = Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${r("ZZ welcome letter")}</w:p><w:p>${r("Dear [Full name], your guardian is [Guardian Name].")}</w:p></w:body></w:document>`),
  }));
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // 1. import a Word file: the place that matches the catalogue is filled from the record, the other is typed in
  await page.goto("/admin/studio?s=documents");
  await page.getByTestId("studio-import-file").click();
  const w = page.getByTestId("wizard");
  await expect(w.getByTestId("wizard-next")).toBeDisabled();
  await page.getByTestId("import-file-input").setInputFiles({ name: `zz-welcome-${tag}.docx`, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx });
  await expect(w.getByTestId("import-preview")).toContainText("ZZ welcome letter");
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("import-place-source")).toHaveCount(2);
  await expect(w.getByTestId("import-place-source").first()).not.toHaveValue("");  // "Full name" matched a catalogue field
  await expect(w.getByTestId("import-place-source").nth(1)).toHaveValue("");       // "Guardian Name" is typed in
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("import-name").fill(`ZZ Imported ${tag}`);
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("wizard-finish").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 30_000 });
  const item = sql(`select id from public.studio_items where name = 'ZZ Imported ${tag}'`);
  expect(sql(`select string_agg(x #>> '{source,kind}', ',' order by x ->> 'key') from public.studio_versions v, jsonb_array_elements(v.content -> 'variables') x where v.item_id = '${item}'`).split(",").sort()).toEqual(["manual", "record"]);
  expect(sql(`select content #>> '{blocks,0,html}' from public.studio_versions where item_id = '${item}'`)).not.toContain("[Guardian Name]");
  // 2. while editing, each variable is a chip that carries its name, not its code
  await page.getByTestId("studio-checkout").click();
  await page.getByTestId("studio-block").first().click();
  await expect(page.getByTestId("studio-block-text").locator(".var-chip").first()).toBeVisible();
  await expect(page.getByTestId("studio-chips")).toContainText("Guardian Name");
  await page.getByTestId("studio-discard").click();
  // 3. a translation is started: its own document, recorded against the original
  await page.getByTestId("studio-tab-used").click();
  await page.getByTestId("studio-translation-language").selectOption("hi");
  await page.getByTestId("studio-translation-add").click();
  await expect.poll(() => sql(`select language from public.studio_items where translation_of = '${item}'`)).toBe("hi");
  expect(sql(`select name from public.studio_items where translation_of = '${item}'`)).toBe(`ZZ Imported ${tag} (Hindi)`);
  // 4. a header being drafted offers a brand kit
  const client = await signedInClient(admin.email);
  const header = await client.rpc("studio", { p_action: "create", p_args: { kind: "header", name: `ZZ Kit-aware header ${tag}`, content: { html: "<p>Header</p>" } } });
  expect(header.error).toBeNull();
  const hid = (header.data as { item: string }).item;
  expect((await client.rpc("studio", { p_action: "checkout", p_args: { item: hid } })).error).toBeNull();
  await page.goto(`/admin/studio?s=headers&open=${hid}`);
  await expect(page.getByTestId("studio-part-kit")).toContainText("Brand kit");
});

test("STUDIO-COMPLIANCE: a requirement from the register blocks a document until the source is verified and a reviewer decides it", async ({ page }) => {
  const admin = await createAdmin("studio-compliance");
  const client = await signedInClient(admin.email);
  await letterheadInUse(client);
  const tag = Date.now().toString(36);
  const rpc = async (fn: string, action: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, { p_action: action, p_args: args }); expect(r.error, `${action}: ${r.error?.message ?? ""}`).toBeNull(); return r.data as Record<string, string>; };
  const policy = (await rpc("studio", "create", { kind: "policy", name: `ZZ Refund policy ${tag}`, content: { html: "<p>ZZ refunds</p>" } })).item;
  await rpc("studio", "submit", { item: policy }); await rpc("studio", "approve", { item: policy });
  const docType = `ZZ Offer ${tag}`;
  const doc = (await rpc("studio", "create", { kind: "document_template", name: `ZZ Letter ${tag}`, content: { title: "ZZ letter", blocks: [{ type: "text", html: "<p>Dear student</p>" }], variables: [] } })).item;
  await rpc("studio_rel", "set_scope", { item: doc, doc_type: docType });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // the register: a source from an official site, its version, a requirement for this document type, linked to the policy
  await page.goto("/admin/studio?s=regulations");
  await page.getByTestId("register-source-new").click();
  await page.getByTestId("register-source-title").fill(`ZZ Test Act ${tag} (test data)`);
  await page.getByTestId("register-source-url").fill("https://example.com/law");
  await expect(page.getByTestId("register-source-save")).toBeDisabled();  // only an official site
  await page.getByTestId("register-source-url").fill("https://www.legislation.gov.au/zz-test");
  await page.getByTestId("register-source-save").click();
  const source = page.getByTestId("register-source").filter({ hasText: `ZZ Test Act ${tag}` });
  await source.getByRole("button", { expanded: false }).click();
  await source.getByTestId("register-version-new").click();
  await page.getByTestId("register-version-label").fill("ZZ compilation 1");
  await page.getByTestId("register-version-from").fill("2026-01-01");
  await page.getByTestId("register-version-save").click();
  await expect(source.getByTestId("register-version")).toContainText("Verification required");
  await source.getByTestId("register-requirement-new").click();
  await page.getByTestId("register-requirement-ref").fill("ZZ s 1");
  await page.getByTestId("register-requirement-title").fill("ZZ refunds are explained");
  await page.getByTestId("register-requirement-doctypes").fill(docType);
  await page.getByTestId("register-requirement-students").selectOption("international");
  await page.getByTestId("register-requirement-save").click();
  await source.getByTestId("register-link-pick").selectOption(policy);
  await expect(source.getByTestId("register-link")).toContainText(`ZZ Refund policy ${tag}`);
  await shot(page, "studio-register");
  // the document's Compliance tab: listed, and Verified is not possible while the source is unverified
  await page.goto(`/admin/studio?s=documents&open=${doc}`);
  await page.getByTestId("studio-tab-compliance").click();
  await page.getByTestId("compliance-students").selectOption("international");
  const row = page.getByTestId("compliance-row").filter({ hasText: "ZZ refunds are explained" });
  await expect(row.getByTestId("compliance-status")).toHaveText("Source verification required");
  await expect(page.getByTestId("compliance-summary")).toContainText("cannot be published");
  await rpc("studio", "submit", { item: doc });
  expect((await client.rpc("studio", { p_action: "approve", p_args: { item: doc } })).error?.message).toMatch(/compliance review is not finished/);
  await rpc("studio", "reject", { item: doc, note: "Finish the compliance review first" });  // a waiting change shows only Approve and Reject
  await rpc("studio", "checkout", { item: doc });
  await rpc("studio", "checkin", { item: doc, note: "for the review", content: { title: "ZZ letter", blocks: [{ type: "text", html: "<p>Dear student</p>" }], variables: [] } });
  // a person verifies the source, then the reviewer decides
  await page.goto("/admin/studio?s=regulations");
  await source.getByRole("button", { expanded: false }).click();
  await source.getByTestId("register-verify-open").click();
  await expect(page.getByTestId("register-verify-save")).toBeDisabled();
  await page.getByTestId("register-verify-note").fill("ZZ compared with the official page");
  await page.getByTestId("register-verify-save").click();
  await expect(source.getByTestId("register-version")).toContainText("Verified");
  await page.goto(`/admin/studio?s=documents&open=${doc}`);
  await page.getByTestId("studio-tab-compliance").click();
  await expect(row.getByTestId("compliance-status")).toHaveText("Missing");
  await row.getByTestId("compliance-decide").click();
  await row.getByTestId("compliance-form-status").selectOption("verified");
  await row.getByTestId("compliance-form-section").fill("Refunds and cancellation");
  await row.getByTestId("compliance-form-save").click();
  await expect(row.getByTestId("compliance-status")).toHaveText("Verified");
  await expect(page.getByTestId("compliance-summary")).toContainText("Every mandatory requirement has a current decision");
  await shot(page, "studio-compliance");
  await rpc("studio", "submit", { item: doc });
  await rpc("studio", "approve", { item: doc });
  expect(sql(`select jsonb_array_length(matrix) from public.studio_compliance_snapshots where item_id = '${doc}'`)).toBe("1");
  expect(sql(`select policy_version = public.studio_latest_published('${policy}') from public.studio_compliance_rows where item_id = '${doc}'`)).toBe("t");
});

test("STUDIO-DRAFT: Create with Logi makes a working draft from approved content; unknown variables and invented parts never get in", async ({ page }) => {
  const admin = await createAdmin("studio-draft");
  const client = await signedInClient(admin.email);
  await letterheadInUse(client);
  const tag = Date.now().toString(36);
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "policy", name: `ZZ Draft policy ${tag}`, content: { html: "<p>ZZ refunds are paid within the stated period.</p>" } } });
  const policy = (made.data as { item: string }).item;
  expect((await client.rpc("studio", { p_action: "submit", p_args: { item: policy } })).error).toBeNull();
  expect((await client.rpc("studio", { p_action: "approve", p_args: { item: policy } })).error).toBeNull();
  const asked: Array<Record<string, unknown>> = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  // the AI answer is stubbed (no provider in the lab), in the shape the server returns after its allow-list
  await page.route(/\/functions\/v1\/document-signing(\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (body.action !== "studio_draft") return route.continue();
    asked.push(body);
    const part = (body.parts as Array<{ item: string; version: string; name: string }>).find((p) => p.item === policy)!;
    await route.fulfill({ headers: cors, json: { title: "ZZ Letter of Offer", variables: ["student.full_name"], missing: ["Commencement date"], questions: [], flags: ["“Law” names a law or a numbered section in Logi's own words: check it."], uncovered: [], coverage: [], prompt: "Lab prompt",
      sections: [{ heading: "Greeting", type: "text", html: "<p>Dear {{student.full_name}}, we are pleased to offer you a place.</p>", requirements: [] }, { heading: part.name, type: "part", part: { item: part.item, version: part.version }, requirements: [] }] } });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/studio?s=documents");
  // the document wizard: who it is for, its name, the letterhead in use, then what it should say
  await page.getByTestId("studio-new").click();
  await page.getByTestId("studio-new-wizard").click();
  const w = page.getByTestId("wizard");
  await w.getByTestId("wizard-who-student").click();
  await w.getByRole("button", { name: "Overseas" }).click();
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("wizard-name").fill(`ZZ Offer ${tag}`);
  await w.getByTestId("wizard-next").click();
  await expect(w.getByTestId("wizard-letterhead-pick")).toHaveValue("");  // the letterhead in use
  await w.getByTestId("wizard-next").click();
  await w.getByTestId("wizard-how-logi").click();
  await expect(w.getByTestId("wizard-finish")).toBeDisabled();
  await w.getByTestId("wizard-purpose").fill("Create a Letter of Offer for an international student");
  await shot(page, "studio-logi-draft");
  await w.getByTestId("wizard-finish").click();
  // it opens as a working draft with Logi's notes
  await expect(page.getByTestId("studio-ai-notes")).toContainText("It is a proposal", { timeout: 30_000 });
  await expect(page.getByTestId("studio-ai-missing")).toContainText("Commencement date");
  await expect(page.getByTestId("studio-ai-flag")).toContainText("names a law");
  // what went to the AI: public details and names only
  const sent = asked[0];
  expect(sent.audience).toMatchObject({ student_type: "international" });
  expect(JSON.stringify(sent.organisation)).not.toMatch(/@|phone|address/i);
  expect((sent.variables as Array<{ key: string }>).some((v) => v.key === "student.full_name")).toBe(true);
  expect(JSON.stringify(sent)).not.toMatch(/blackhole|zz\.|@example/i);
  const item = sql(`select id from public.studio_items where doc_type = 'ZZ Offer ${tag}'`);
  expect(sql(`select compliance_context ->> 'student_type' from public.studio_items where id = '${item}'`)).toBe("international");
  expect(sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'published'`), "nothing is published").toBe("0");
  expect(sql(`select count(*) from public.studio_events where item_id = '${item}' and action = 'ai_draft'`)).toBe("1");
  // check it in: a draft version with Logi's text and the approved policy linked (not copied)
  await page.getByTestId("studio-checkin-note").fill("Logi draft, reviewed");
  await page.getByTestId("studio-checkin").click();
  await expect.poll(() => sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'draft'`)).toBe("2");
  const latest = `(select id from public.studio_versions where item_id = '${item}' order by created_at desc limit 1)`;
  expect(sql(`select child_item_id || ':' || mode from public.studio_links where parent_version_id = ${latest} and child_item_id = '${policy}'`)).toBe(`${policy}:follow`);
  expect(sql(`select content #>> '{blocks,0,html}' from public.studio_versions where id = ${latest}`)).toContain("{{student_full_name}}");
  expect(sql(`select content #>> '{variables,0,source,field}' from public.studio_versions where id = ${latest}`)).toBe("student.full_name");
  expect(sql(`select content::text from public.studio_versions where id = ${latest}`)).not.toContain("refunds are paid within");
});

test("STUDIO-DESIGN: the AI Design Assistant designs a header, refines it, keeps every option in the library and fills only the working copy", async ({ page }) => {
  const admin = await createAdmin("studio-design");
  const client = await signedInClient(admin.email);
  const assistant = `ZZ Assistant header ${Date.now().toString(36)}`;  // no two items share a name
  // a header to edit, checked out by this admin (the assistant only fills a working copy)
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "header", name: assistant, content: { html: "<p>Old header</p>" } } });
  expect(made.error).toBeNull();
  const item = (made.data as { item: string }).item;
  sql("update public.studio_designs set favourite = false");  // lab only: earlier runs' favourites would be listed first
  const already = Number(sql("select count(*) from public.studio_designs where design_kind = 'header' and favourite and not archived").trim());
  expect((await client.rpc("studio", { p_action: "checkout", p_args: { item } })).error).toBeNull();
  // the AI answer is stubbed (no provider in the lab); the round is kept through the real public.studio_design as the signed-in admin
  const asked: Array<Record<string, unknown>> = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  await page.route(/\/functions\/v1\/document-signing(\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (body.action !== "studio_design") return route.continue();
    asked.push(body);
    const n = asked.length;
    const options = ["Navy band", "Clean split", "Centred classic", "Side bar"].slice(0, Number(body.count) || 3).map((name, i) => ({
      name: `${name} ${n}`, why: "A clear, balanced header.",
      palette: { primary: ["#1F2A44", "#0F766E", "#7C3AED", "#B91C1C"][i], secondary: "#3B4A6B", accent: n > 1 ? "#0EA5E9" : "#F26B21", heading: "#1F2A44", body: "#222222", background: "#FFFFFF", border: "#D0D5DD", muted: "#555555" },
      spec: { layout: ["band", "split_codes", "logo_centre", "logo_left"][i], lines: [{ role: "name", size: "l", bold: true, colour: "heading" }, { role: "codes", size: "xs", colour: "muted" }, { role: "contact", size: "xs", colour: "muted" }], accent: ["none", "thick_rule", "double_rule", "side_bar"][i], accentColour: "accent", logo: { show: true, height: 16 } },
    }));
    const auth = route.request().headers()["authorization"];
    const kept = await fetch(`${E2E_API_URL}/rest/v1/rpc/studio_design`, { method: "POST", headers: { apikey: E2E_ANON_KEY, authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({ p_action: "keep", p_args: { conversation: body.conversation ?? null, design_kind: "header", component_kind: "header", answers: body.answers, instruction: body.instruction ?? "", source: "ai", provider: "openai", model: "lab-stub", based_on: body.based_on ?? null, options } }) });
    const k = await kept.json() as { conversation: string; round: number; ids: string[] };
    if (!kept.ok) throw new Error(`keep failed: ${JSON.stringify(k)}`);
    await route.fulfill({ headers: cors, json: { conversation: k.conversation, round: k.round, reply: `Round ${k.round}: I made ${options.length} headers.`, prompt: `Lab prompt for round ${k.round}`, provider: "openai", model: "lab-stub", options: options.map((o, i) => ({ id: k.ids[i], ...o })) } });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/studio?open=${item}`);
  await expect(page.getByTestId("studio-item")).toBeVisible();
  await page.getByTestId("studio-design-open").click();
  const drawer = page.getByTestId("design-assistant");
  await expect(drawer.getByTestId("design-questions")).toBeVisible();
  // LOGI-DESIGN: Logi opens beside the assistant and is its chat
  const logi = page.getByTestId("assistant-drawer");
  await expect(logi).toHaveCount(0);  // DESIGN-BOX: the text box is on this screen; Logi does not open
  // a design idea picture (a tiny PNG) goes with the message
  await drawer.getByTestId("design-logi-sign-picture-input").setInputFiles({ name: "idea.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
  await expect(drawer.getByTestId("design-logi-sign-picture")).toBeVisible();
  await expect(drawer.getByTestId("design-brand")).toBeAttached();  // the organisation details are loaded before the first message
  await drawer.getByTestId("design-logi-sign-input").fill("Formal header with the logo left and our codes underneath");
  await drawer.getByTestId("design-logi-sign-send").click();
  await expect(drawer.getByTestId("design-option")).toHaveCount(3);
  await expect(drawer.getByTestId("design-a4").first()).toBeVisible();
  expect(asked[0].answers).toMatchObject({ Brief: "Formal header with the logo left and our codes underneath" });
  expect(String(asked[0].picture)).toMatch(/^data:image\/jpeg;base64,/);
  await expect(drawer.getByTestId("design-logi-sign-reply")).toContainText("Round 1: I made 3 headers.");
  await expect(drawer.getByTestId("design-logi-sign-picture")).toHaveCount(0);
  expect(JSON.stringify(asked[0].brand ?? {})).not.toMatch(/date_of_birth|usi|passport/i);
  await shot(page, "studio-design-options");
  // refine one option: a second round, the first kept above for comparison
  await drawer.getByRole("button", { name: "Select Clean split 1" }).click();
  await drawer.getByTestId("design-logi-sign-input").fill("less orange");
  await drawer.getByTestId("design-logi-sign-send").click();
  await expect(drawer.getByTestId("design-round")).toHaveCount(2);
  expect(asked[1].instruction).toBe("less orange");
  expect(asked[1].based_on).toBeTruthy();
  expect(asked[1].picture ?? null).toBeNull();
  expect(JSON.stringify(asked[1].chat)).toContain("Round 1: I made 3 headers.");
  await expect(drawer.getByTestId("design-logi-sign-reply").last()).toContainText("Round 2");
  // SAVE-DESIGNS: an option has only Use this and Save; Saved designs offer Edit and Delete
  for (const gone of ["Refine", "Favourite", "Compare", "Designer tools", "Duplicate", "Archive"]) await expect(drawer.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
  await drawer.getByTestId("design-save").first().click();
  await expect(drawer.getByTestId("design-saved")).toHaveCount(1);
  await drawer.getByTestId("design-save").first().click();
  await expect(drawer.getByTestId("design-saved")).toHaveCount(2);
  // edit a saved design: change the layout by hand, live preview, saved in its place
  await drawer.getByTestId("design-tab-library").click();
  await drawer.getByTestId("design-library").getByTestId("design-edit").first().click();
  const tools = drawer.getByTestId("design-editor");
  await tools.getByLabel("Header layout").selectOption("minimal");
  await tools.getByLabel("Accent line").selectOption("thick_rule");
  await expect(tools.getByTestId("design-a4")).toBeVisible();
  await tools.getByTestId("design-editor-save").click();
  await expect(drawer.getByTestId("design-editor")).toHaveCount(0);
  await expect.poll(() => sql("select count(*) from public.studio_designs where source = 'edit' and spec->>'layout' = 'minimal' and spec->>'accent' = 'thick_rule'").trim()).not.toBe("0");
  await drawer.getByTestId("design-tab-new").click();
  // Saved designs: the two saved (the edited one in place of its original), delete one, reuse without the AI
  await drawer.getByTestId("design-tab-library").click();
  await expect(drawer.getByTestId("design-library").getByTestId("design-option")).toHaveCount(already + 2);
  await drawer.getByTestId("design-library").getByTestId("design-delete").last().click();
  await drawer.getByTestId("design-library").getByTestId("design-delete-yes").click();
  await expect(drawer.getByTestId("design-library").getByTestId("design-option")).toHaveCount(already + 1);
  await page.reload();
  await page.getByTestId("studio-design-open").click();
  await page.getByTestId("design-tab-library").click();
  await expect(page.getByTestId("design-library").getByTestId("design-option")).toHaveCount(already + 1);
  const before = asked.length;
  await page.getByTestId("design-library").getByTestId("design-use").first().click();
  await expect(page.getByTestId("design-note")).toContainText("press Save and publish to put it in use");
  expect(asked.length).toBe(before);
  await shot(page, "studio-design-library");
  // the working copy holds the drawn header (no AI markup); nothing was published
  await page.getByTestId("design-assistant").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("design-assistant")).toHaveCount(0);
  await page.getByTestId("studio-save").click();
  await expect.poll(() => sql(`select working_content->>'html' from public.studio_items where id = '${item}'`)).toContain("background-color");
  const row = sql(`select working_content->>'html' from public.studio_items where id = '${item}'`);
  expect(row).toContain("background-color");
  expect(row).not.toContain("<script");
  expect(sql(`select count(*) from public.studio_versions where item_id = '${item}' and state = 'published'`).trim()).toBe("0");
  expect(sql(`select count(*) from public.studio_designs where status = 'used' and used_item = '${item}'`).trim()).toBe("1");
  // a kept design never changes; another person cannot read the library
  expect(() => sql(`update public.studio_designs set spec = '{}'::jsonb where used_item = '${item}'`)).toThrow(/never changed/);
  const student = await signedInClient((await createStudentLogin()).email).catch(() => null);
  if (student) { const r = await student.from("studio_designs").select("id"); expect(r.data ?? []).toHaveLength(0); expect((await student.rpc("studio_design", { p_action: "keep", p_args: {} })).error?.message).toMatch(/Only an Admin/); }
  // SCREEN-HINTS: on a phone the list shows a newer draft under In use, and the help explains when the version changes
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/studio?s=headers");
  await expect(page.getByTestId("studio-row").filter({ hasText: assistant }).first()).toBeVisible();  // earlier lab runs leave the same name
  await page.getByTestId("studio-list-help").locator("summary").click();
  await expect(page.getByTestId("studio-list-help")).toContainText("It changes only when a new version is approved");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/screen-hints-phone.png` });
});

test("INTEGRATION-OWN-KEYS: Xero app keys save, a declined sign-in keeps them with a Sign in button, and Remove asks first", async ({ page }) => {
  sql("delete from integration_private.oauth_states where connection_id in (select id from public.integration_connections where connector_id = 'xero')");
  const admin = await createAdmin("own-keys"), began = sql("select clock_timestamp()");
  await signInThroughTheForm(page, admin.email); await expect(page).toHaveURL(/\/admin/);
  // The lab's real function and Vault. Only the callback address (always https on the server) becomes this test's, and Xero is a blank page.
  let refuseSave = true, provider = "";
  await page.route("**/functions/v1/integrations-admin*", async (route) => {
    const request = route.request(); if (request.method() !== "POST") return route.continue();
    const { action } = request.postDataJSON() as { action: string };
    if (action === "oauth_app_save" && refuseSave) { refuseSave = false; return route.fulfill({ status: 409, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: "The keys were not saved." }) }); }
    const headers = { ...request.headers() }; delete headers.origin;
    const response = await route.fetch({ headers });
    if (action !== "oauth_setup") return route.fulfill({ response });
    return route.fulfill({ response, json: { ...(await response.json()), callbackUrl: `http://127.0.0.1:${E2E_PORT}/admin/integrations/credentials` } });
  });
  await page.route("https://login.xero.com/**", (route) => { provider = route.request().url(); return route.fulfill({ contentType: "text/html", body: "<h1>Xero sign-in</h1>" }); });

  await page.goto("/admin/integrations/credentials?provider=xero");
  await expect(page.getByText("Reads staff, pay items and payroll calendars from Xero Payroll.")).toBeVisible();
  await expect(page.getByText(/adapter setup required/i)).toHaveCount(0);
  const add = page.getByRole("button", { name: "Add connection" });
  await expect(add.or(page.getByLabel("Client secret"))).toBeVisible(); if (await add.isVisible()) await add.click();
  const id = page.getByLabel("Client ID"), secret = page.getByLabel("Client secret");
  await id.fill("LAB-CLIENT-ID-7788"); await secret.fill("lab-made-up-secret"); await page.getByRole("button", { name: "Save & sign in" }).click();
  // A refused save: the reason beside the form, the ID kept, the secret asked for again.
  await expect(page.getByRole("alert").filter({ hasText: "The keys were not saved. Enter the client secret again." })).toBeVisible();
  await expect(id).toHaveValue("LAB-CLIENT-ID-7788"); await expect(secret).toHaveValue("");
  await secret.fill("lab-made-up-secret"); await page.getByRole("button", { name: "Save & sign in" }).click();
  await expect(page.getByRole("heading", { name: "Xero sign-in" })).toBeVisible();
  expect(new URL(provider).searchParams.get("client_id")).toBe("LAB-CLIENT-ID-7788");
  // Declined at Xero: back on Xero with the keys saved.
  await page.goto(`/admin/integrations/credentials?error=access_denied&state=${encodeURIComponent(new URL(provider).searchParams.get("state")!)}`);
  const keys = page.getByTestId("integration-app-keys");
  await expect(keys).toContainText("Using your organisation\u2019s keys"); await expect(keys).toContainText("Keys saved. Sign in to finish."); await expect(keys).toContainText("7788");
  await expect(keys.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled(); await expect(secret).toHaveCount(0);
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/own-keys-saved.png` });
  const stored = "select coalesce(string_agg(public.integration_credential_read(id, 'api_key'), ''), '') || '|' || bool_or(credential_configured) || '|' || min(status) from public.integration_connections where connector_id = 'xero'";
  expect(sql(stored)).toBe('{"version":1,"app":{"clientId":"LAB-CLIENT-ID-7788","clientSecret":"lab-made-up-secret","environment":"production"}}|false|not_connected');
  await keys.getByRole("button", { name: "Remove app keys" }).click();
  const drawer = page.getByRole("dialog"); await expect(drawer).toContainText("Remove the Xero app keys?");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/own-keys-remove.png` });
  await drawer.getByRole("button", { name: "Remove app keys" }).click();
  await expect(secret).toBeVisible(); expect(sql(stored)).toBe("|false|not_connected");
  expect(sql(`select string_agg(code, ',' order by l.created_at) from public.integration_logs l where l.connector_id = 'xero' and l.created_at > '${began}'`)).toBe("app_keys_saved,app_keys_removed");
});

// WEBSITE-CMS-1 (owner 2027-01-02: "everything must be controlled by cms, don't put anything in front end, even color of website too")
test("WEBSITE-CMS: the home page, its colours and its wording come from the CMS, and a draft shows only after Publish", async ({ page }) => {
  test.setTimeout(300_000);
  // lab only: a college, three pages and a home page of sections (the lab starts with no website content)
  sql(`insert into public.cms_settings(id, name, short_name, phone, email, admissions_email, address, rto, cricos) values (1, 'ZZ Test College', 'ZZ', '03 0000 0000', 'zz@blackhole.postmarkapp.com', 'zza@blackhole.postmarkapp.com', '1 Test Street, Melbourne VIC 3000', '00000', '00000X') on conflict (id) do nothing`);
  sql(`insert into public.cms_pages(id, name, slug, title, status, seo_title) values ('zz-home', 'Home', '/', 'Home', 'Published', 'ZZ Test College home'), ('zz-courses', 'Our Courses', '/our-courses', 'Our Courses', 'Published', ''), ('zz-about', 'About Us', '/about-us', 'About Us', 'Published', '') on conflict (id) do nothing`);
  const layout = JSON.stringify([
    { id: "zz-hero", kind: "hero", hidden: false, content: { headline: "ZZ headline one", intro: "ZZ intro", search: true, button1_label: "ZZ find", button1_target: "page:/our-courses", button2_label: "ZZ apply", button2_target: "flow:application" } },
    { id: "zz-cta", kind: "cta", hidden: false, content: { heading: "ZZ agents", button1_label: "ZZ become", button1_target: "flow:agent-signup" } },
    { id: "zz-hidden", kind: "text", hidden: true, content: { heading: "ZZ hidden section" } },
  ]).replace(/'/g, "''");
  sql(`insert into public.cms_page_layouts(page_id, draft, published, published_at) select id, '${layout}'::jsonb, '${layout}'::jsonb, now() from public.cms_pages where slug = '/' on conflict (page_id) do update set draft = excluded.draft, published = excluded.published`);
  // WEBSITE-CMS-2: the other pages are section lists too (lab only: the pages and their sections)
  sql(`insert into public.cms_pages(id, name, slug, title, status, body) values ('zz-news', 'News and articles', '/news', 'News and articles', 'Published', ''), ('zz-events', 'Events', '/events', 'Events', 'Published', ''), ('zz-visa', 'Student visa', '/student-visa', 'Student visa', 'Published', '<p>ZZ visa text from the page record</p>') on conflict (id) do nothing`);
  const put = (id: string, sections: unknown[]) => sql(`insert into public.cms_page_layouts(page_id, draft, published, published_at) values ('${id}', '${JSON.stringify(sections)}'::jsonb, '${JSON.stringify(sections)}'::jsonb, now()) on conflict (page_id) do update set draft = excluded.draft, published = excluded.published`);
  put("zz-courses", [{ id: "c-head", kind: "page_head", hidden: false, content: { intro: "ZZ courses intro" } }, { id: "c-all", kind: "course_catalogue", hidden: false, content: {} }]);
  put("zz-news", [{ id: "n-head", kind: "page_head", hidden: false, content: {} }, { id: "n-list", kind: "articles", hidden: false, content: { filters: true } }]);
  put("zz-events", [{ id: "e-head", kind: "page_head", hidden: false, content: {} }, { id: "e-list", kind: "events", hidden: false, content: { show_empty: true } }]);
  sql(`delete from public.cms_navigation_items where id like 'zzm%'; insert into public.cms_navigation_items(id, parent_id, label, to_path, external, visible, sort) values ('zzm01',null,'ZZ Home','/',false,true,1),('zzm02',null,'ZZ Courses','/our-courses',false,true,2),('zzm03',null,'ZZ About the college','/about-us',false,true,3),('zzm04',null,'ZZ Students','',false,true,4),('zzm04a','zzm04','ZZ Student visa','/student-visa',false,true,1),('zzm05',null,'ZZ News and articles','/news',false,true,5),('zzm06',null,'ZZ Events and open days','/events',false,true,6),('zzm07',null,'ZZ Another long menu item','/about-us',false,true,7),('zzm08',null,'ZZ One more long menu item','/about-us',false,true,8),('zzm09',null,'ZZ Yet another menu item','/about-us',false,true,9),('zzm10',null,'ZZ Still one more item','/about-us',false,true,10),('zzm11',null,'','/about-us',false,true,11),('zzm12',null,'ZZ Last item','/events',false,true,12)`);
  sql(`delete from public.cms_articles where slug like 'zz-%'; delete from public.cms_events where title like 'ZZ %'`);
  sql(`update public.cms_theme set draft = jsonb_set(jsonb_set(draft, '{colours,button}', '"#b8460b"'), '{colours,button_text}', '"#ffffff"'); update public.cms_theme set published = draft; update public.cms_site_texts set value = 'Apply now' where key = 'header.apply'; update public.cms_site_texts set value = '' where key = 'cookie.text'`);

  // the public home page: sections, theme colours and wording from the database
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ headline one" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("ZZ hidden section")).toHaveCount(0);                      // a hidden section is not sent to visitors
  const apply = page.locator("header").getByRole("link", { name: "Apply now" });
  await expect(apply).toHaveAttribute("href", "/enroll-now");                            // the button opens the application steps, not a form
  await expect(apply).toHaveCSS("background-color", "rgb(184, 70, 11)");                 // the theme's button colour
  await expect(page.locator("header").getByText("RTO 00000 · CRICOS 00000X")).toBeVisible();
  await expect(page.getByRole("link", { name: "ZZ become" })).toHaveAttribute("href", "/become-an-agent");
  await expect(page.getByRole("region", { name: "Privacy policy" })).toHaveCount(0);      // no cookie wording yet: no notice
  // the student switch is remembered
  await page.getByRole("button", { name: "Local student" }).click();
  await expect(page.getByRole("button", { name: "Local student" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "Local student" })).toHaveAttribute("aria-pressed", "true", { timeout: 40_000 });
  // search finds a page
  await page.getByTestId("site-search-open").click();
  await page.getByTestId("site-search-input").fill("about");
  await expect(page.locator("#site-search").getByRole("link", { name: "About Us" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#site-search")).toHaveCount(0);
  // WEBSITE-MENU: one row; what does not fit is under the last group; a group opens, and closes on Escape; the phone has the Menu button
  const menu = page.getByTestId("site-menu");
  await expect(menu.getByRole("link", { name: "ZZ Home" })).toBeVisible();
  const box = async (name: string) => (await menu.getByText(name, { exact: true }).first().boundingBox())!;
  expect((await box("ZZ Home")).y, "the menu is one row").toBe((await box("ZZ Courses")).y);
  await expect(page.getByTestId("site-menu-more")).toBeVisible();                            // twelve items do not fit on one row
  await menu.getByRole("button", { name: "ZZ Students" }).click();
  await expect(page.getByTestId("site-menu-panel").getByRole("link", { name: "ZZ Student visa" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("site-menu-panel")).toHaveCount(0);
  await page.getByTestId("site-menu-more").click();
  await expect(page.getByRole("link", { name: "ZZ Last item" })).toBeVisible();              // an item that did not fit is still reachable
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByTestId("site-menu")).toHaveCount(0);
  await page.getByTestId("site-menu-open").click();
  await expect(page.getByTestId("site-menu-list").getByRole("link", { name: "ZZ Last item" })).toBeVisible();
  await page.getByTestId("site-menu-list").getByRole("button", { name: "ZZ Students" }).click();
  await expect(page.getByTestId("site-menu-list").getByRole("link", { name: "ZZ Student visa" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "no sideways scroll on a phone").toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });

  // the CMS: edit the hero in the draft; visitors do not see it until Publish
  const admin = await createAdmin("website-cms");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/website");
  await expect(page.getByTestId("website-sections")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("website-page-state")).toHaveText("Published");
  await expect(page.getByTestId("website-page-publish")).toBeDisabled();                 // nothing to publish yet
  await page.getByTestId("section-edit-hero").click();
  await expect(page.getByTestId("website-section-drawer")).toBeVisible();
  await expect(page).toHaveURL(/open=section(:|%3A)zz-hero/);                            // a drawer over the screen, kept in the address
  await page.getByLabel("Headline", { exact: true }).fill("ZZ headline two");
  await page.getByTestId("section-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("saved to the draft");
  await expect(page.getByTestId("website-page-state")).toHaveText("Draft has changes");
  expect(sql(`select (published -> 0 -> 'content' ->> 'headline') || '|' || (draft -> 0 -> 'content' ->> 'headline') from public.cms_page_layouts l join public.cms_pages p on p.id = l.page_id where p.slug = '/'`)).toBe("ZZ headline one|ZZ headline two");
  await page.getByTestId("website-preview-open").click();
  await expect(page.getByTestId("website-preview").getByRole("heading", { name: "ZZ headline two" })).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  await page.getByTestId("website-page-publish").click();
  await expect(page.getByTestId("website-notice")).toContainText("Published");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ headline two" })).toBeVisible({ timeout: 40_000 });

  // the theme: a hard-to-read pair is flagged and cannot be published; a readable one goes live
  await page.goto("/admin/website?tab=theme");
  await expect(page.getByTestId("theme-contrast")).toContainText("passes the contrast check", { timeout: 40_000 });
  await page.getByTestId("colour-button_text").fill("#c8560b");
  await expect(page.getByTestId("theme-contrast")).toContainText("Button text on Button");
  await page.getByTestId("theme-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Theme draft saved");
  await expect(page.getByTestId("theme-publish")).toBeDisabled();
  await expect(page.getByTestId("theme-publish-why")).toContainText("hard to read");
  await page.getByTestId("colour-button_text").fill("#ffffff");
  await page.getByTestId("colour-button").fill("#0b5cb8");
  await page.getByTestId("theme-save").click();
  await expect(page.getByTestId("theme-publish")).toBeEnabled();
  await page.getByTestId("theme-publish").click();
  await expect(page.getByTestId("website-notice")).toContainText("Theme published");

  // the wording: a button label and the cookie notice
  await page.goto("/admin/website?tab=wording");
  await page.getByTestId("text-edit-header.apply").click();
  await page.getByTestId("text-value").fill("ZZ start now");
  await page.getByTestId("text-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Wording saved");
  await expect(page.getByTestId("text-header.apply")).toContainText("ZZ start now");      // the table behind the drawer shows it, in place
  await page.getByTestId("text-edit-cookie.text").click();
  await page.getByTestId("text-value").fill("ZZ this site stores your choices.");
  await page.getByTestId("text-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Wording saved");
  await page.goto("/");
  const start = page.locator("header").getByRole("link", { name: "ZZ start now" });
  await expect(start).toBeVisible({ timeout: 40_000 });
  await expect(start).toHaveCSS("background-color", "rgb(11, 92, 184)");                 // the published theme colour
  const notice = page.getByRole("region", { name: "Privacy policy" });
  await expect(notice).toContainText("ZZ this site stores your choices.");
  await notice.getByRole("button", { name: "Only what is needed" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(start).toBeVisible({ timeout: 40_000 });
  await expect(notice).toHaveCount(0);                                                   // the answer is remembered

  // WEBSITE-CMS-2: pages drawn from their sections; an article and an event written in the CMS
  await page.goto("/our-courses");
  await expect(page.getByRole("heading", { level: 1, name: "Our Courses" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("ZZ courses intro")).toBeVisible();
  await expect(page.getByText("No courses are published yet.")).toBeVisible();              // an honest empty state, from the site wording
  await page.goto("/student-visa");                                                          // a page with no sections: its title and written text
  await expect(page.getByRole("heading", { level: 1, name: "Student visa" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("ZZ visa text from the page record")).toBeVisible();
  await page.goto("/events");
  await expect(page.getByText("No event is coming up.")).toBeVisible({ timeout: 40_000 });
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-new").click();
  await expect(page.getByTestId("article-drawer")).toBeVisible({ timeout: 40_000 });
  await page.getByLabel("Title", { exact: true }).fill("ZZ first article");
  await page.getByLabel("Topic").fill("ZZ topic");
  await page.getByTestId("article-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Article saved");
  await expect(page.getByTestId("article-publish-zz-first-article")).toBeDisabled();        // no summary or text yet
  await page.getByTestId("article-edit-zz-first-article").click();
  await page.getByLabel("Summary").fill("ZZ article summary");
  await page.getByTestId("article-body").fill("ZZ first paragraph\n\n## ZZ a heading\n\nZZ second paragraph");
  await page.getByTestId("article-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Article saved");
  await page.goto("/news/zz-first-article");
  await expect(page.getByText("This article is not published.")).toBeVisible({ timeout: 40_000 });   // a draft is not on the website
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-publish-zz-first-article").click();
  await expect(page.getByTestId("website-notice")).toContainText("Published");
  await page.goto("/news");
  await page.getByTestId("article-list").getByRole("link", { name: /ZZ first article/ }).click();
  await expect(page).toHaveURL(/\/news\/zz-first-article$/);
  await expect(page.getByRole("heading", { level: 1, name: "ZZ first article" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "ZZ a heading" })).toBeVisible();
  await expect(page.getByTestId("article")).toContainText("RTO 00000");                    // the college's codes under every article
  await page.goto("/admin/website?tab=events");
  await page.getByTestId("event-new").click();
  await page.getByLabel("Title", { exact: true }).fill("ZZ open day");
  const soon = new Date(Date.now() + 3 * 86_400_000); soon.setHours(10, 0, 0, 0);
  await page.getByLabel("Starts").fill(new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  await page.getByLabel("Button label").fill("ZZ book a place");
  await page.getByLabel("The button opens").selectOption("flow:enquiry");
  await page.getByLabel("Show on the website").check();
  await page.getByTestId("event-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Event saved");
  await page.goto("/events");
  await expect(page.getByTestId("event-list")).toContainText("ZZ open day", { timeout: 40_000 });
  await expect(page.getByRole("link", { name: "ZZ book a place" })).toHaveAttribute("href", "/enquire");   // an existing flow, not a form
  // WEBSITE-CMS-3: the event takes bookings with one place; its button opens the enquiry steps under the event's own address
  await page.goto("/admin/website?tab=events");
  await page.getByTestId("event-edit").first().click();
  await page.getByTestId("event-bookings").check();
  await page.getByTestId("event-places").fill("1");
  await page.getByTestId("event-save").click();
  await expect(page.getByTestId("website-notice")).toContainText("Event saved");
  await page.goto("/events");
  await expect(page.getByTestId("event-list")).toContainText("1 places left", { timeout: 40_000 });
  await expect(page.getByRole("link", { name: "ZZ book a place" })).toHaveAttribute("href", /^\/enquire\/[0-9a-f]{8}$/);
  sql(`insert into public.social_leads(name, email, campaign_id, platform) select 'ZZ Booker', 'zz-booker@blackhole.postmarkapp.com', campaign_id, 'event' from public.cms_events where title = 'ZZ open day'`);
  await page.goto("/events");
  await expect(page.getByTestId("event-list")).toContainText("Full", { timeout: 40_000 });
  await expect(page.getByRole("link", { name: "Join the waiting list" })).toBeVisible();   // full: the waiting list, through the same steps
  sql(`delete from public.social_leads where email = 'zz-booker@blackhole.postmarkapp.com'`);
  // an article with a gap in square brackets cannot be published
  sql(`insert into public.cms_articles(slug, title, summary, body) values ('zz-gap', 'ZZ gap article', 'ZZ summary', 'ZZ starts on [date].')`);
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-publish-zz-gap").click();
  await expect(page.getByTestId("website-error")).toContainText("gap marked in square brackets", { timeout: 40_000 });
  // WEBSITE-REMAINING: a position page in the website's look, its labels from the site wording; a Contract role
  sql(`delete from hr.jobs where title = 'ZZ contract trainer'; insert into hr.jobs(id, title, description, employment_type, location, status, salary, closes_on) values ('7c000000-0000-4000-8000-0000000000e1', 'ZZ contract trainer', 'ZZ teach the workshop classes.', 'contract', 'Melbourne', 'open', '$60 an hour', public.course_intake_today() + 10)`);
  await page.goto("/careers/7c000000-0000-4000-8000-0000000000e1");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ contract trainer" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("job-facts")).toContainText("Contract");
  await expect(page.getByTestId("job-facts")).toContainText("Closes");
  await expect(page.getByTestId("job-apply")).toHaveText("Apply for this position");
  await expect(page.getByTestId("job-apply")).toHaveAttribute("href", "/careers/7c000000-0000-4000-8000-0000000000e1/apply");
  sql(`delete from hr.jobs where id = '7c000000-0000-4000-8000-0000000000e1'`);
  // an address that is no page says so in the site's own wording
  await page.goto("/zz-no-such-page");
  await expect(page.getByTestId("not-found")).toContainText("Page not found", { timeout: 40_000 });
  sql(`delete from public.cms_articles where slug like 'zz-%'; delete from public.cms_events where title like 'ZZ %'`);
  sql(`update public.cms_theme set draft = jsonb_set(draft, '{colours,button}', '"#b8460b"'); update public.cms_theme set published = draft; update public.cms_site_texts set value = 'Apply now' where key = 'header.apply'; update public.cms_site_texts set value = '' where key = 'cookie.text'`);
});

// EMPLOYER-JOBS (owner 2027-01-02): an outside employer posts a job; an Admin confirms the ABN and approves it
test("EMPLOYER-JOBS: an employer signs in to their workspace and posts a job; it is approved only after an Admin confirms the ABN", async ({ page }) => {
  test.setTimeout(240_000);
  sql(`insert into public.board_settings(enabled) select true where not exists (select 1 from public.board_settings where tenant_id is null); update public.board_settings set enabled = true where tenant_id is null`);   // lab only: the board on
  const email = `zz.employer.${Date.now()}@blackhole.postmarkapp.com`;
  const userId = await createAuthUser(email);
  const abn = "51824753556";
  sql(`delete from public.board_ads where employer_id in (select id from public.board_employers where abn = '${abn}'); delete from public.board_employers where abn = '${abn}'`);
  sql(`select public.board_employer_register('{"userId":"${userId}","businessName":"ZZ Garage","abn":"${abn}","contactName":"Zz Owner","email":"${email}"}'::jsonb)`);
  // the sign-up page explains itself and refuses a wrong ABN before anything is sent
  await page.goto("/employer/sign-up");
  await expect(page.getByTestId("employer-sign-up")).toBeVisible({ timeout: 40_000 });
  await page.getByTestId("employer-abn").fill("12345678901");
  await page.getByTestId("employer-submit").click();
  await expect(page.getByText("Enter your 11-digit ABN.")).toBeVisible();
  // the employer signs in and lands in the employer workspace, not a staff or student one
  await signInThroughTheForm(page, email);
  await expect(page).toHaveURL(/\/employer$/, { timeout: 40_000 });
  await expect(page.getByTestId("employer-page")).toContainText("ZZ Garage");
  await page.getByTestId("employer-job-new").click();
  await expect(page).toHaveURL(/open=job(:|%3A)new/);
  await page.getByTestId("employer-job-title").fill("ZZ workshop hand");
  await page.getByTestId("employer-job-details").fill("ZZ help the mechanics in the workshop.");
  await expect(page.getByTestId("employer-job-save")).toBeDisabled();                    // hours, pay, suburb and a time are still missing
  await page.getByTestId("employer-job-hours").fill("15");
  await page.getByTestId("employer-job-pay").fill("$30 an hour");
  await page.getByTestId("employer-job-place").fill("Footscray");
  const soon = new Date(Date.now() + 2 * 86_400_000); soon.setHours(10, 0, 0, 0);
  await page.getByTestId("employer-job-time-0").fill(new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  await page.getByTestId("employer-job-save").click();
  await expect(page.getByTestId("employer-notice")).toContainText("The college checks the job");
  await expect(page.getByTestId("employer-job-state")).toHaveText("Waiting for the college");
  expect(sql(`select status || '|' || (extra ->> 'hoursPerWeek') from public.board_ads where employer_id = (select id from public.board_employers where abn = '${abn}')`)).toBe("waiting|15");
  await page.getByRole("button", { name: "Sign out" }).click();
  // the Admin: Approve is greyed until the ABN is confirmed
  const admin = await createAdmin("employer-jobs");
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/board?tab=approve");
  await expect(page.getByTestId("board-employer")).toContainText("ZZ Garage", { timeout: 40_000 });
  await expect(page.getByTestId("board-approve")).toBeDisabled();
  await expect(page.getByTestId("board-approve-why")).toContainText("confirm the employer's ABN first");
  await page.getByTestId("board-employer-abn-ok").click();
  await expect(page.getByTestId("board-employer-abn")).toHaveText("ABN confirmed.");
  await page.getByTestId("board-approve").click();
  await expect.poll(() => sql(`select status from public.board_ads where employer_id = (select id from public.board_employers where abn = '${abn}')`)).toBe("live");
  sql(`delete from public.board_ads where employer_id in (select id from public.board_employers where abn = '${abn}'); delete from public.board_employers where abn = '${abn}'`);
});

// POLICY-RULE-VARIABLES (owner 2027-01-02: "when you start wizard second page give variables which are used in policy ... those must go on policy rules page")
test("POLICY-RULE-VARIABLES: the policy wizard's second page offers the rules as variables; a policy shows its rules and Compliance, Rules shows the policy", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("policy-rules");
  const client = await signedInClient(admin.email);
  await letterheadInUse(client);
  const tag = Date.now().toString(36);
  const made = await client.rpc("studio", { p_action: "create", p_args: { kind: "policy", name: `ZZ Complaints policy ${tag}`, content: { html: "<p>We start assessing a complaint within {{compliance_complaints_start_working_days}}.</p>" } } });
  expect(made.error, made.error?.message ?? "").toBeNull();
  const item = (made.data as { item: string }).item;
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  // the wizard: page two lists the rules with their values now, each with the variable to write
  await page.goto("/admin/studio?s=library&a=policies");
  await page.getByTestId("studio-new").click();
  await page.getByTestId("studio-new-wizard").click();
  await expect(page.getByTestId("wizard-step-rules")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("policy-rule-picker"), "VARIABLES-FIRST: the variables are the first page").toBeVisible();
  await expect(page.getByTestId("policy-rule-picker")).toContainText("{{compliance_privacy_request_days}}");
  await expect(page.getByTestId("policy-rule-picker")).toContainText("30 days after the request");
  await page.getByTestId("policy-rule-privacy.request_days").check();
  await expect(page.getByTestId("policy-rule-picker")).toContainText("1 chosen");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("wizard-next").click();
  await expect(page.getByTestId("policy-rule-chips")).toContainText("{{compliance_privacy_request_days}}");   // on the Write page: what to type
  // a policy written with a rule variable shows that rule on its own page, with the value now
  expect(sql(`select string_agg(setting_key || ':' || in_text, ',') from public.studio_item_rules where item_id = '${item}'`)).toBe("complaints.start_working_days:true");
  await page.goto(`/admin/studio?s=library&a=policies&open=${item}`);
  await expect(page.getByTestId("policy-rules")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("policy-rule-row-complaints.start_working_days")).toContainText("Written in the policy as a variable");
  await page.getByTestId("policy-rules-change").click();
  await page.getByTestId("policy-rules-drawer").getByTestId("policy-rule-privacy.request_days").check();
  await page.getByTestId("policy-rules-save").click();
  await expect(page.getByTestId("policy-rule-row-privacy.request_days")).toContainText("Chosen; not written in the text yet");
  // the rules page names the policy under each value it uses
  await page.goto("/admin/compliance?tab=rules");
  await expect(page.getByTestId("values-table")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("value-row-complaints.start_working_days")).toContainText(`ZZ Complaints policy ${tag}`);
  await expect(page.getByTestId("value-row-privacy.request_days")).toContainText(`ZZ Complaints policy ${tag}`);
  // FORM-QUESTIONS-AI (owner 2027-01-02): the AI suggests a new form's questions (a fixed answer here), the person changes them, the form is created with them
  await page.route("**/functions/v1/document-signing**", async (route) => {
    const raw = route.request().postData() ?? "", body = raw.startsWith("{") ? JSON.parse(raw) as { action?: string } : {};
    if (body.action === "studio_write") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ options: [{ name: "Form", html: "<p>ZZ first day away</p><p>ZZ told your trainer?</p><p>ZZ kind of leave</p>" }] }) });
    if (body.action === "document_read") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ fields: [{ label: "ZZ first day away", type: "date" }, { label: "ZZ told your trainer?", type: "yes_no" }, { label: "ZZ kind of leave", type: "choice", choices: ["Medical", "Family", "Other"] }, { label: "ZZ not wanted", type: "text" }] }) });
    return route.continue();
  });
  await page.goto("/admin/studio?s=forms");
  await page.getByTestId("studio-new").click();
  await page.getByTestId("studio-new-blank-form").click();
  await page.getByTestId("fill-in-name").fill(`ZZ Leave request ${tag}`);
  await page.getByTestId("fill-in-new").click();
  await expect(page.getByTestId("form-ask-row")).toHaveCount(4, { timeout: 30_000 });
  await page.getByTestId("form-ask-row").nth(3).getByTestId("form-ask-keep").uncheck();          // one the AI suggested is not wanted
  await page.getByTestId("form-ask-add").click();                                                 // one of our own is added
  await page.getByTestId("form-ask-row").nth(4).getByTestId("form-ask-label").fill("ZZ supporting document");
  await page.getByTestId("form-ask-row").nth(4).getByTestId("form-ask-type").selectOption("file");
  await expect(page.getByTestId("form-ask-create")).toHaveText("Create the form with 4 questions");
  await page.getByTestId("form-ask-create").click();
  await expect(page.getByTestId("studio-item")).toBeVisible({ timeout: 40_000 });
  expect(sql(`select string_agg((q ->> 'label') || '=' || (q ->> 'type') || coalesce('=' || jsonb_array_length(q -> 'choices'), ''), ',' order by o) from public.studio_items i, jsonb_array_elements((select v.content from public.studio_versions v where v.item_id = i.id order by v.created_at limit 1) -> 'form' -> 'added') with ordinality x(q, o) where i.name = 'ZZ Leave request ${tag}'`))
    .toBe("ZZ first day away=date,ZZ told your trainer?=yes_no,ZZ kind of leave=choice=3,ZZ supporting document=file");
});
