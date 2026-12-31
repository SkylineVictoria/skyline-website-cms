import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  PASSWORD, PDF, anonClient, signOutEverywhere, createStudentLogin, latestLink, signInThroughTheForm, candidateAction, createAdmin, createAuthUser, createEditor, employeeAction, staffAction, staffActionShown, staffActions, expectStatus, hrMails, onboard, person, protectedPdf, resetRateLimits, setHrMailMode, shot, signInAsAdmin, signedInClient, sql, staffAdmin, staffAt, staffTab, waitForHrMail, choose, selectOf } from "./support";

// Staff > Employees (HR-02g) in the browser, against the LOCAL lab stack only: the sidebar, tabs, every lifecycle action with its
// confirmation dialog (withdraw, deactivate, reactivate, reject, reopen, links), failed emails with Retry, and the status history.
/** SHOTS_DIR set: pictures with made-up people. */
const pictures = async (page: Page, name: string) => { const dir = process.env.SHOTS_DIR; if (!dir) return; mkdirSync(dir, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one
test.beforeEach(() => { resetRateLimits(); });
test.afterEach(async () => { await setHrMailMode("ok"); });

test("Staff is its own sidebar group with Candidates, Employees and Jobs; the old and the Master Data addresses redirect", async ({ page }) => {
  const admin = await createAdmin("menu-admin");
  const someone = await staffAt(await signedInClient(admin.email), "menu", "documents_submitted");
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff");
  await expect(page).toHaveURL(/\/admin\/staff\/employees$/);
  await page.goto(`/admin/staff/${someone.id}`);
  await expect(page).toHaveURL(new RegExp(`/admin/staff/employees/${someone.id}$`));
  await expect(page.getByText(someone.email).first()).toBeVisible();
  // SIMPLE-MENU (2026-11-29): the group is called HR and holds Employees, Candidates and Jobs (the database rows below are unchanged).
  const sidebar = page.locator("nav[aria-label='Admin']").first();
  const hrGroup = sidebar.getByRole("button", { name: "HR", exact: true });
  await expect(hrGroup).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "HRMS" })).toHaveCount(0);
  if (!(await sidebar.locator('a[href="/admin/staff/employees"]').isVisible())) await hrGroup.click();
  for (const [route, label] of [["/admin/staff/employees", "Employees"], ["/admin/staff/candidates", "Candidates"], ["/admin/jobs", "Jobs"]]) await expect(sidebar.locator(`a[href="${route}"]`)).toContainText(label);
  // Jobs lives under Website (20261110200000).
  expect(sql(`select parent_id || '/' || label from public.admin_menu_items where route = '/admin/jobs'`)).toBe("website/Jobs");
  expect(sql(`select string_agg(route, ',' order by sort_order) from public.admin_menu_items where parent_id = 'website' and route in ('/admin/jobs', '/admin/staff/candidates')`)).toBe("/admin/jobs,/admin/staff/candidates");
  expect(sql(`select parent_id || '/' || label || '/' || route from public.admin_menu_items where id = 'agency_staff'`)).toBe("staff/Employees//admin/staff/employees");
  expect(sql(`select string_agg(id, ',' order by sort_order) from public.admin_menu_items where parent_id = 'staff' and is_enabled`)).toBe("agency_staff,staff_trainer_hours,staff_timesheets,staff_leave,staff_pay_schedules,staff_locations,staff_holidays,staff_xero,staff_templates");
  await page.goto("/admin/candidates");
  await expect(page).toHaveURL(/\/admin\/staff\/candidates$/);
  await page.goto(`/admin/employees/${someone.id}`);
  await expect(page).toHaveURL(new RegExp(`/admin/staff/employees/${someone.id}$`));
  await page.goto("/admin/jobs?tab=applicants");
  await expect(page).toHaveURL(/\/admin\/staff\/candidates$/);
});

test("Candidates: a manual candidate (no login) gets a resume through staff-admin; a decline without the email closes the application and the person", async ({ page }) => {
  const admin = await createAdmin("manual-admin");
  const job = sql(`insert into hr.jobs(title, description, employment_type, location) values ('E2E Manual ${Date.now()}', 'Teach.', 'part_time', 'Sydney') returning id || '|' || title`).split("\n")[0].split("|");
  const who = person("manual");
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/staff/candidates?job=${job[0]}`);
  await page.getByTestId("candidate-add").click();
  await page.getByTestId("hr-person-first").fill("Mia");
  await page.getByTestId("hr-person-last").fill("Manual");
  await page.getByTestId("hr-person-email").fill(who.email);
  await page.getByTestId("hr-person-phone").fill(who.local);
  await choose(page.getByTestId("candidate-job"), job[0]);
  await page.getByTestId("candidate-recruiter-notes").fill("Referred by a trainer.");
  await page.getByTestId("candidate-save").click();
  await expect(page).toHaveURL(/\/admin\/staff\/candidates\/[0-9a-f-]{36}$/);
  const profileId = sql(`select id from hr.staff_profiles where email = '${who.email}'`);
  expect(sql(`select status || '/' || (select count(*) from auth.users where lower(email) = '${who.email}') from hr.staff_profiles where id = '${profileId}'`)).toBe("applied/0");
  await page.getByTestId("candidate-upload-resume").setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("MZ not a pdf") });
  await expect(page.getByText(/Attach a PDF or Word/)).toBeVisible();
  expect(sql(`select resume_path is null from hr.staff_applications where profile_id = '${profileId}'`)).toBe("t");
  await page.getByTestId("candidate-upload-resume").setInputFiles({ name: "cv.pdf", mimeType: "application/pdf", buffer: PDF });
  await expect(page.getByTestId("candidate-view-resume")).toContainText("cv.pdf");
  expect(sql(`select (resume_path like '${profileId}/resume/%')::text from hr.staff_applications where profile_id = '${profileId}'`)).toBe("true");
  await candidateAction(page, "declined", async () => {
    await page.getByTestId("candidate-reason").fill("Role filled");
    await page.getByTestId("candidate-notify").uncheck();
  });
  await expect(page.getByTestId("record-drawer").getByTestId("candidate-status")).toHaveText("Declined");
  await expect(page.getByTestId("candidate-actions")).toHaveCount(0);
  expect(sql(`select p.status || '/' || (select count(*) from hr.staff_emails e where e.profile_id = p.id and e.kind = 'rejected') from hr.staff_profiles p where p.id = '${profileId}'`)).toBe("rejected/0");
});

test("withdraw an offer: the dialog needs a note, the status goes back and the offer link stops working", async ({ page }) => {
  const admin = await createAdmin("withdraw-admin");
  const p = await staffAt(await signedInClient(admin.email), "withdraw", "offer_sent");
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/staff/employees/${p.id}`);
  await expectStatus(page, "Offer sent");
  await staffAction(page, "withdraw_offer");
  await expect(page.getByTestId("staff-action-status")).toContainText("Offer sent");
  await expect(page.getByTestId("staff-action-status")).toContainText("Documents submitted");
  await expect(page.getByTestId("staff-decision-confirm")).toBeDisabled(); await expect(page.getByTestId("still-missing")).toContainText("a reason of at least 5 characters"); // ATTENDANCE-APPROVALS
  await page.getByTestId("staff-decision-note").fill("Role filled internally");
  await page.getByTestId("staff-decision-confirm").click();
  await expectStatus(page, "Documents submitted");
  expect((await onboard({ action: "offer_open", t: p.offerToken! })).status).toBe(403);
  await page.getByTestId("staff-tab-emails").click(); await expect(page.getByTestId("staff-history")).toContainText("Role filled internally"); await page.goBack();
  // The offer letter can be sent again (the pay details are still in).
  await expect(page.getByTestId("staff-action-send_offer")).toBeVisible();
});

test("deactivate and reactivate an Admin: asked about the admin access, which only comes back when it is given again", async ({ page }) => {
  const admin = await createAdmin("deact-admin");
  // an active staff member who is also an Admin
  const them = await createAdmin("deact"), p = { id: randomUUID(), email: them.email };
  sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) select '${p.id}', auth_user_id, 'E2E', 'deact', email, 'active' from public.cms_users where email = '${p.email}'; insert into hr.employment(profile_id) values ('${p.id}') on conflict do nothing`);
  expect(sql(`select c.status from public.cms_users c join hr.staff_profiles s on s.auth_user_id = c.auth_user_id where s.id = '${p.id}'`)).toBe("Active");
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/staff/employees/${p.id}`);
  await page.getByRole("button", { name: /^More for / }).click(); await page.getByTestId("employee-onboarding").click();
  await expect(page.getByTestId("staff-detail-status")).toContainText(/^Active/);
  await choose(page.getByTestId(`staff-status-${p.id}`), { value: "inactive" });
  await expect(page.getByTestId("also-admin")).toBeVisible();
  await page.getByTestId("last-day").fill(sql("select hr.local_date(now())")); // today: at once
  await page.getByTestId("staff-decision-note").fill("Left the company");
  await expect(page.getByTestId("deactivate-confirm")).toBeDisabled(); // the admin access must be decided first
  await page.getByTestId("also-admin-remove").click();
  await page.getByTestId("deactivate-confirm").click();
  await expect(page.getByTestId("staff-detail-status")).toContainText(/^Inactive/);
  expect(sql(`select c.status from public.cms_users c join hr.staff_profiles s on s.auth_user_id = c.auth_user_id where s.id = '${p.id}'`)).toBe("Inactive");
  const meWhileInactive = await (await signedInClient(p.email)).rpc("hr_staff_me");
  expect((meWhileInactive.data as { status: string; documents: unknown[] }).status).toBe("inactive");
  expect((meWhileInactive.data as { documents: unknown[] }).documents).toHaveLength(0);
  await choose(page.getByTestId(`staff-status-${p.id}`), { value: "active" });
  // HR-CASUAL-LEAVE (2026-12-30): they have no job type yet, so it is asked before they are made active
  await expect(page.getByTestId("staff-status-type-save")).toBeDisabled(); await choose(page.getByTestId("staff-status-type"), "part_time"); await page.getByTestId("staff-status-type-save").click();
  await expect(page.getByTestId("staff-detail-status")).toContainText(/^Active/);
  expect(sql(`select c.status from public.cms_users c join hr.staff_profiles s on s.auth_user_id = c.auth_user_id where s.id = '${p.id}'`)).toBe("Inactive");
  // the access change is in the log with its reason
  const log = (await (await signedInClient(admin.email)).rpc("people_access_history", { p_key: `s:${p.id}` })).data as { before: string | null; after: string | null; reason: string }[];
  expect(log[0].reason).toContain("Left the company");
});

// DYNAMIC-DOCUMENTS release 4: a staff offer letter's own question is answered before the letter is made.
test("a staff offer asks its question before the letter is shown", async ({ page }) => {
  const admin = await createAdmin("offer-question"), p = await staffAt(await signedInClient(admin.email), "offer-question", "documents_submitted");
  const id = sql("select id from hr.sign_templates where category = 'offer_letter' and status = 'active' and deleted_at is null order by created_at limit 1"), html = sql(`select encode(convert_to(body_html, 'utf8'), 'hex') from hr.sign_templates where id = '${id}'`);
  try {
    sql(`update hr.sign_templates set body_html = body_html || '<p>Your desk: {{x_desk}}</p>' where id = '${id}'`);
    await signInAsAdmin(page, admin.email);
    await page.goto(`/admin/staff/employees/${p.id}`);
    await staffAction(page, "send_offer");
    await choose(page.getByTestId("offer-letter-template"), id);
    await expect(page.getByTestId("offer-questions")).toContainText("Desk");
    await expect(page.getByTestId("offer-preview-next")).toBeDisabled();
    await page.locator("#offer-x_desk").fill("Level 2, desk 7");
    await page.waitForTimeout(500); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/dynamic-staff-offer.png` });
    await page.getByTestId("offer-preview-next").click();
    await expect(page.getByTestId("offer-pdf-preview")).toBeVisible({ timeout: 30_000 });
  } finally { sql(`update hr.sign_templates set body_html = convert_from(decode('${html}', 'hex'), 'utf8') where id = '${id}'`); }
});

// HR-CASUAL-LEAVE (owner 2026-12-30): "the preview must open only when it is asked for, and never hide 'Use a PDF I upload instead'".
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) test(`the offer letter preview opens only when asked for, and a PDF can be uploaded at any step (${label})`, async ({ page }) => {
  const admin = await createAdmin(`offer-ask-${label}`), p = await staffAt(await signedInClient(admin.email), `offer-ask-${label}`, "documents_submitted"); let previews = 0;
  page.on("request", (r) => { if (r.method() === "POST" && (r.postData() ?? "").includes('"offer_preview"')) previews++; });
  await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto(`/admin/staff/employees/${p.id}`);
  const picker = page.getByTestId("offer-letter-template"), pdf = page.getByTestId("offer-pdf-preview"), shown = picker.locator("xpath=preceding-sibling::*[@data-select-trigger][1]"), ask = page.getByTestId("offer-preview-next"), send = page.getByTestId("offer-send-confirm");
  const shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/offer-${name}-${label}.png` }); } };
  const upload = async () => { await shown.click(); await expect(page.getByRole("option", { name: "Use a PDF I upload instead…" })).toBeVisible(); await page.getByRole("option", { name: "Use a PDF I upload instead…" }).click(); await expect(page.getByTestId("offer-upload-file")).toBeVisible(); };
  await staffAction(page, "send_offer"); await expect(shown).toBeInViewport();
  const first = sql("select id from hr.sign_templates where category = 'offer_letter' and status = 'active' and deleted_at is null order by created_at limit 1"); await choose(picker, first);
  // a chosen letter opens nothing by itself; it can be sent or looked at
  await expect(ask).toBeEnabled(); await expect(send).toBeEnabled(); await expect(send).toBeInViewport(); await page.waitForTimeout(2000); expect(previews).toBe(0); await expect(pdf).toHaveCount(0); await expect(page.getByTestId("offer-letter-preview")).toBeHidden(); await shot("choose");
  await upload(); expect(previews).toBe(0); await choose(picker, first);
  // asked for: the PDF opens once, with the same picker above it
  await ask.click(); await expect(pdf).toBeVisible({ timeout: 30_000 }); expect(previews).toBe(1); await expect(shown).toBeInViewport(); await expect(send).toBeEnabled(); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1); await shot("preview");
  await upload(); await expect(pdf).toHaveCount(0); await expect(send).toBeDisabled(); await page.waitForTimeout(1000); expect(previews).toBe(1); await shot("upload");
  await page.getByTestId("offer-upload-file").setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: await protectedPdf() }); await send.click(); await expect(page.getByTestId("offer-send-error")).toContainText("password-protected or encrypted"); await expect(shown).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click(); await expectStatus(page, "Documents submitted");
});

test("tabs, a failed rejection email with Retry, reopen and revoke, and a protected offer refused", async ({ page }) => {
  const admin = await createAdmin("tabs-admin");
  const adminClient = await signedInClient(admin.email);
  const p = await staffAt(adminClient, "tabs", "documents_submitted");
  await signInAsAdmin(page, admin.email);

  await page.goto("/admin/staff/employees");
  await page.getByRole("tab", { name: "Onboarding" }).click();
  await page.getByLabel("Search employees").fill(p.email);
  await expect(page.getByTestId("employees-table")).toContainText(p.email);
  await page.getByTestId(`employee-row-${p.id}`).getByRole("link").click();
  await expectStatus(page, "Documents submitted");

  // An uploaded PDF instead of a template: a protected one is refused before anything is sent.
  await staffAction(page, "send_offer");
  await choose(page.getByTestId("offer-letter-template"), "__upload");
  await page.getByTestId("offer-upload-file").setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: await protectedPdf() });
  await page.getByTestId("offer-send-confirm").click(); // OFFER-PREVIEW-INLINE (2026-12-09): an uploaded letter is sent from the same screen, no Next
  await expect(page.getByTestId("offer-send-error")).toContainText("password-protected or encrypted");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expectStatus(page, "Documents submitted");

  await setHrMailMode("fail");
  await employeeAction(page, "reject", async () => page.getByTestId("staff-decision-note").fill("Not this time"));
  await expectStatus(page, "Rejected");
  await expect(page.getByTestId("staff-email-failed")).toBeVisible();
  // (A rejected person is in no list tab of the current Employees page; the test stays on their page.)
  await setHrMailMode("ok");
  await staffTab(page, "emails"); // STAFF-WORKSPACE-GUIDE (2026-12-09): the emails and their Retry are on their own tab
  await page.locator("[data-testid^='staff-email-retry-']").first().click();
  await expect(page.getByTestId("staff-email-failed")).toHaveCount(0);
  await waitForHrMail(p.email, /Your staff application/);

  await employeeAction(page, "reopen", async () => page.getByTestId("staff-decision-note").fill("Second look"));
  await expectStatus(page, "Applied");
  await employeeAction(page, "send_documents_link");
  await expectStatus(page, "Invited");
  await expect(await staffActionShown(page, "resend_documents_link")).toHaveText("Resend link");
  await staffAction(page, "revoke_link");
  await expect(page.getByTestId("staff-action-status")).toContainText("does not change");
  await page.getByTestId("staff-decision-confirm").click();
  await expect(page.getByTestId("staff-decision-confirm")).toHaveCount(0); await expect.poll(() => staffActions(page)).not.toContain("Revoke link");
  await expectStatus(page, "Invited");
});

// STAFF-OFFER-FULL-PART-TIME (2026-11-24) and OFFER-NO-MOBILE (2026-12-09) replaced "Start onboarding": Send an offer asks name, email and role, emails
// nothing yet and opens the offer details; the document link can still be sent from the person's page.
test("Add employee: Send an offer emails nobody until the offer or the document link is sent, the same email or mobile cannot be added twice, Add as Active now needs no email; Rejected / Withdrawn lists a withdrawn application", async ({ page }) => {
  test.setTimeout(150_000);
  const admin = await createAdmin("add-admin");
  await signInAsAdmin(page, admin.email);
  const who = person("added"), direct = person("direct");
  const fill = async (mode: "onboard" | "active", email: string) => {
    await page.goto("/admin/staff/employees");
    await page.getByTestId("employee-add").click();
    await page.getByTestId(`employee-mode-${mode}`).check();
    await page.getByTestId("employee-firstName").fill("Ada");
    await page.getByTestId("employee-lastName").fill("Added");
    await page.getByTestId("employee-email").fill(email);
    await page.getByRole("dialog").getByRole("combobox", { name: "Role" }).click();
    await page.getByRole("option", { name: /^Trainer/ }).first().click();
    await expect(page.locator("#employee-phone-input")).toHaveCount(0); // ADD-EMPLOYEE-LEAN (2026-12-09): no mobile is asked when adding, in either way
    if (mode === "active") await choose(page.getByTestId("employee-job-type-add"), "part_time"); await page.getByTestId("employee-save").click();
  };

  // Send an offer: the record is made as an application, nothing is emailed, the offer details are asked next.
  await fill("onboard", who.email);
  await expect(page).toHaveURL(/\/admin\/staff\/employees\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("pay-details-inline")).toBeVisible();
  const profileId = sql(`select id from hr.staff_profiles where email = '${who.email}'`);
  expect(sql(`select status || '/' || (select count(*) from auth.users where lower(email) = '${who.email}') || '/' || (select count(*) from hr.staff_emails e where e.profile_id = p.id) from hr.staff_profiles p where id = '${profileId}'`)).toBe("applied/0/0");
  await page.getByTestId("pay-details-inline").getByRole("button", { name: "Cancel" }).click();
  await expectStatus(page, "Applied");
  // The document link first, from their page.
  await employeeAction(page, "send_documents_link");
  await expectStatus(page, "Invited");
  await expect(page.getByTestId("staff-notice")).toContainText("document link was emailed");
  await expect(page.getByTestId("staff-onboarding-progress")).toHaveAttribute("data-stage", "documents_requested");
  await waitForHrMail(who.email, /your documents/i);
  await staffTab(page, "emails");
  await expect(page.getByTestId("staff-history")).toContainText("Added by an administrator");
  expect(sql(`select status || '/' || (select count(*) from auth.users where lower(email) = '${who.email}') from hr.staff_profiles where id = '${profileId}'`)).toBe("invited/0");

  // The same email cannot be added twice (2026-11-12): the live check flags it under the field and Save stays disabled.
  await page.goto("/admin/staff/employees");
  await page.getByTestId("employee-add").click();
  await page.getByTestId("employee-mode-onboard").check();
  await page.getByTestId("employee-firstName").fill("Ada");
  await page.getByTestId("employee-lastName").fill("Again");
  await page.getByTestId("employee-email").fill(` ${who.email.toUpperCase()}`);
  await expect(page.getByTestId("email-in-use")).toContainText("This email is already in use. Please use a different email address.");
  await expect(page.getByTestId("employee-save")).toBeDisabled();
  expect(sql(`select count(*) from hr.staff_profiles where email = '${who.email}'`)).toBe("1");

  // Add as Active now: no email, Active at once, on the employee page.
  const before = (await hrMails(direct.email)).length;
  await fill("active", direct.email);
  await page.getByTestId("payroll-cancel").click(); // PAYROLL-ONE-PLACE (2026-12-29): their Payroll form comes next, in the same drawer
  await expect(page).toHaveURL(/\/admin\/staff\/employees\/[0-9a-f-]{36}$/);
  expect(sql(`select status from hr.staff_profiles where email = '${direct.email}'`)).toBe("active");
  expect((await hrMails(direct.email)).length).toBe(before);
  // The same mobile with a new email is refused by the database (the form no longer asks it, the server rule stays).
  const adminClient = await signedInClient(admin.email), second = person("added-new");
  const save = (id: string | null, email: string) => adminClient.rpc("hr_admin_emp_save", { p_id: id, p_person: { firstName: "Ada", lastName: "Added", email, phone: `+61${direct.local.replace(/^0/, "")}`, ...(id ? {} : { roleType: "trainer", employmentType: "casual" }) } });
  expect((await save(sql(`select id from hr.staff_profiles where email = '${direct.email}'`), direct.email)).error).toBeNull();
  const refused = await save(null, second.email);
  expect(refused.error?.message ?? "").toContain("Another staff record already uses the mobile number");
  expect(refused.error?.code ?? "").toBe("23505");
  expect(sql(`select count(*) from hr.staff_profiles where email = '${second.email}'`)).toBe("0");

  // Withdraw the first one: it leaves Onboarding and is found under All, as Rejected / Withdrawn, from where it can be opened again.
  await page.goto(`/admin/staff/employees/${profileId}`);
  await employeeAction(page, "reject", async () => {
    await page.getByTestId("staff-decision-note").fill("Withdrew before starting");
    await page.getByTestId("staff-reject-notify").uncheck();
  });
  await expectStatus(page, "Rejected");
  await page.goto("/admin/staff/employees");
  await page.getByRole("tab", { name: "Onboarding" }).click();
  await page.getByLabel("Search employees").fill(who.email);
  await expect(page.getByTestId(`employee-row-${profileId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^All/ }).click();
  await expect(page.getByTestId(`employee-row-${profileId}`)).toContainText(who.email); await expect(page.getByTestId(`employee-row-${profileId}`)).toContainText("Rejected / Withdrawn");
  await shot(page, "employees-rejected-withdrawn-tab");
  await page.getByTestId(`employee-row-${profileId}`).getByRole("link").click();
  await expectStatus(page, "Rejected");
  await expect(page.getByTestId("staff-stage-hint")).toContainText("withdrawn or rejected");
  await expect(page.getByTestId("staff-action-reopen")).toBeVisible();
  await staffTab(page, "emails");
  await expect(page.getByTestId("staff-history")).toContainText("Withdrew before starting");
});

test("Employees > Onboarding: every person shows the stepper and the buttons of their stage (manual candidate, Careers applicant, added by an Admin, documents in, offer signed)", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("stages-admin");
  const adminClient = await signedInClient(admin.email);
  const job = sql(`insert into hr.jobs(title, description, employment_type, location, department, status) values ('E2E Stages ${Date.now()}', 'Teach.', 'full_time', 'Melbourne', 'Training', 'open') returning id`).split("\n")[0];

  // The three kinds of record that were on file before the flow was released.
  // 1. A manual candidate (entered by an Admin, no resume), shortlisted.
  const manual = person("manual");
  const { data: manualApp, error: manualError } = await adminClient.rpc("hr_admin_candidate_save", { p_id: null, p_job: job, p_person: { firstName: "Mi", lastName: "Manual", email: manual.email, phone: manual.phone }, p_cover_letter: "", p_recruiter_notes: "" });
  expect(manualError).toBeNull();
  expect((await adminClient.rpc("hr_admin_candidate_progress", { p_id: manualApp, p_action: "shortlisted", p_interview_at: null, p_interview_notes: null, p_reason: null, p_notify: false })).error).toBeNull();
  const manualId = sql(`select id from hr.staff_profiles where email = '${manual.email}'`);
  // 2. A Careers applicant with a resume, shortlisted.
  const careers = person("careers");
  const careersId = sql(`select public.hr_svc_apply('Pat', 'Careers', '${careers.email}', '${careers.phone}', '${job}', null)->>'profileId'`);
  sql(`update hr.staff_applications set resume_path = '${careersId}/resume/cv.pdf', resume_filename = 'cv.pdf', resume_mime = 'application/pdf', resume_size = 10, resume_uploaded_at = now() where profile_id = '${careersId}'`);
  const careersApp = sql(`select id from hr.job_applications where profile_id = '${careersId}'`);
  expect((await adminClient.rpc("hr_admin_candidate_progress", { p_id: careersApp, p_action: "shortlisted", p_interview_at: null, p_interview_notes: null, p_reason: null, p_notify: false })).error).toBeNull();
  // 3. Someone added by an Admin with "Start onboarding" (the document link is already out).
  const added = person("added2");
  const addedId = String((await staffAdmin(adminClient, { action: "add", firstName: "Hari", lastName: "Added", email: added.email, phone: added.phone })).profileId);
  // And two later stages.
  const docsIn = await staffAt(adminClient, "stagedocs", "documents_submitted");
  const signed = await staffAt(adminClient, "stagesigned", "offer_signed");

  await signInAsAdmin(page, admin.email);
  const open = async (email: string, id: string) => {
    await page.goto("/admin/staff/employees");
    await page.getByRole("tab", { name: "Onboarding" }).click();
    await page.getByLabel("Search employees").fill(email);
    await page.getByTestId(`employee-row-${id}`).getByRole("link").click();
    await expect(page.getByTestId("onboarding-stepper")).toBeVisible();
    await expect(page.locator("[data-testid^='onboarding-step-']")).toHaveCount(9);
  };
  const buttons = () => staffActions(page);
  const stage = () => page.getByTestId("staff-onboarding-progress");

  await open(manual.email, manualId);
  await expect(stage()).toHaveAttribute("data-stage", "shortlisted");
  await expect(page.getByTestId("onboarding-step-shortlisted")).toHaveAttribute("data-state", "current");
  // STAFF-OFFER-FULL-PART-TIME (2026-11-24): the offer may go first, so its pay details are offered from the start.
  expect(await buttons()).toEqual(["Add pay details", "Send document link", "Withdraw / reject"]);
  await shot(page, "onboarding-manual-candidate-shortlisted");

  await open(careers.email, careersId);
  await expect(stage()).toHaveAttribute("data-stage", "shortlisted");
  expect(await buttons()).toEqual(["Add pay details", "Send document link", "Withdraw / reject"]);

  await open(added.email, addedId);
  await expect(stage()).toHaveAttribute("data-stage", "documents_requested");
  expect(await buttons()).toEqual(["Add pay details", "Resend link", "Revoke link", "Withdraw / reject"]);
  await expect(page.getByTestId("staff-stage-hint")).toContainText("Link last sent");

  await open(docsIn.email, docsIn.id);
  await expect(stage()).toHaveAttribute("data-stage", "pay_details");
  expect(await buttons()).toEqual(["Send offer letter", "Edit pay details", "Withdraw / reject"]);

  await open(signed.email, signed.id);
  await expect(stage()).toHaveAttribute("data-stage", "offer_signed");
  expect(await buttons()).toEqual(["Activate employee", "Withdraw / reject"]);

  // The buttons work for the older kinds of record: the manual candidate gets the document link (which hires them for the job)...
  await open(manual.email, manualId);
  await staffAction(page, "send_documents_link");
  await expect(page.getByTestId("staff-action-hire-note")).toContainText("E2E Stages");
  await page.getByTestId("staff-decision-confirm").click();
  await expectStatus(page, "Invited");
  await expect(stage()).toHaveAttribute("data-stage", "documents_requested");
  expect(await buttons()).toEqual(["Add pay details", "Resend link", "Revoke link", "Withdraw / reject"]);
  await waitForHrMail(manual.email, /your documents/i);
  expect(sql(`select status || '/' || stage from hr.job_applications where id = '${manualApp}'`)).toBe("hired/selected");
  // ...the Careers applicant can be withdrawn with a reason...
  await open(careers.email, careersId);
  await employeeAction(page, "reject", async () => { await page.getByTestId("staff-decision-note").fill("Withdrew"); await page.getByTestId("staff-reject-notify").uncheck(); });
  await expectStatus(page, "Rejected");
  // ...and Resend link sends a fresh link to the person added by an Admin.
  await open(added.email, addedId);
  const before = (await hrMails(added.email)).length;
  await employeeAction(page, "resend_documents_link");
  await expect(page.getByTestId("staff-notice")).toContainText("document link was emailed");
  await expect.poll(async () => (await hrMails(added.email)).length).toBe(before + 1);
});

test("HRMS > Templates: create with placeholders, preview with a real employee, duplicate, archive, delete; closed to an Editor", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("tpl-admin");
  const adminClient = await signedInClient(admin.email);
  const p = await staffAt(adminClient, "tpl", "documents_submitted");
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/templates?module=hr");
  // ONE-DOCUMENT-FORM and DOCUMENTS-TABLE (2026-12-24): one table per section instead of a card per kind.
  const standard = page.getByTestId("templates-module-hr").getByTestId("template-row");
  for (const kind of ["offer letter", "offer email", "document request", "document re-upload", "welcome and login", "rejection"]) await expect(standard.filter({ has: page.getByTestId("template-open").getByText(`Standard ${kind}`, { exact: true }) })).toHaveCount(1);
  await shot(page, "templates-list");

  // A new offer letter: placeholders are inserted from the list; an unknown one is refused.
  const name = `E2E letter ${Date.now()}`;
  await page.getByTestId("template-new-document").click(); // ONE-NEW-DOCUMENT (2026-12-24): one New document button, then what it is
  await page.getByTestId("new-document-kind").selectOption("offer_letter");
  await page.getByTestId("new-document-blank").click();
  await page.getByTestId("template-name").fill(name);
  await page.getByTestId("template-subject").fill("Offer for {{full_name}}");
  // ONE-DOCUMENT-FORM (2026-12-24): one editor and one Variables list for every document; a variable goes in as a coloured label.
  await page.getByTestId("template-body-editor").click();
  await page.keyboard.type("Dear ");
  await page.getByTestId("letter-var-first_name").click();
  await page.keyboard.type(", you start as ");
  await page.getByTestId("letter-var-position").click();
  await page.keyboard.type(" on ");
  await page.getByTestId("letter-var-start_date").click();
  await page.keyboard.type(" at ");
  await page.getByTestId("letter-var-pay_rate").click();
  await page.keyboard.type(". {{bogus}}");
  await page.getByTestId("template-save").click();
  await expect(page.getByTestId("template-error")).toContainText("{{bogus}}");
  await page.getByTestId("template-body-editor").click();
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 10; i++) await page.keyboard.press("Backspace");
  await shot(page, "template-editor");
  await page.getByTestId("template-save").click();
  await expect(page.getByTestId("templates-notice")).toContainText("added");
  expect(sql(`select replace(body_html, '&nbsp;', ' ') ~ 'Dear \\{\\{first_name\\}\\}, you start as \\{\\{position\\}\\} on \\{\\{start_date\\}\\} at \\{\\{pay_rate\\}\\}' from hr.sign_templates where name = '${name}'`)).toBe("t");

  // Preview with the employee's real details.
  const row = page.getByTestId("template-row").filter({ hasText: name }).first();
  await row.getByTestId("template-preview").click(); // ONE-PREVIEW (2026-12-24): the PDF first, a real person from there
  await page.getByTestId("preview-tab-pdf").click();
  await expect(page.getByTestId("template-preview-body")).toContainText("Dear Asha, you start as Trainer (Commercial Cookery)");
  await page.getByTestId("template-preview-search").fill(p.email);
  await expect(page.getByTestId("template-preview-person").locator(`option[value="${p.id}"]`)).toHaveCount(1);
  await choose(page.getByTestId("template-preview-person"), p.id);
  await expect(page.getByTestId("template-preview-body")).toContainText("Dear E2E, you start as Trainer on");
  await expect(page.getByTestId("template-preview-body")).toContainText("at $42.50");
  await expect(page.getByTestId("template-preview-subject")).toHaveText("Offer for E2E tpl");
  await expect(page.getByTestId("template-preview-missing")).toHaveCount(0);
  await shot(page, "template-preview-real-employee");
  await page.getByRole("button", { name: "Close" }).last().click();
  await expect(page.getByTestId("template-preview-body")).toHaveCount(0);
  if (await page.getByTestId("standard-preview").count()) await page.getByRole("button", { name: "Close" }).last().click(); // the document preview under it
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Duplicate, archive and restore.
  await row.getByTestId("template-more").click(); // DOCUMENTS-TABLE: under More
  await row.getByTestId("template-duplicate").click();
  await expect(page.getByTestId("templates-notice")).toContainText("copy");
  const copy = page.getByTestId("template-row").filter({ hasText: `${name} (copy)` });
  await expect(copy).toHaveCount(1);
  page.once("dialog", (d) => { void d.accept(); });
  await copy.getByTestId("template-more").click(); // DOCUMENTS-TABLE: under More
  await copy.getByTestId("template-archive").click();
  await expect(copy).toHaveCount(0);
  await page.getByTestId("templates-show-archived").check();
  await expect(copy).toContainText("Archived");
  await copy.getByTestId("template-restore").click();
  await expect(copy).not.toContainText("Archived");
  // Choose the template explicitly before previewing the letter.
  await page.goto(`/admin/staff/employees/${p.id}`);
  await staffAction(page, "send_offer");
  await expect(page.getByTestId("offer-letter-template")).toHaveValue("");
  await choose(page.getByTestId("offer-letter-template"), { label: name });
  await page.getByTestId("offer-wording").locator("summary").click();
  await expect(page.getByTestId("offer-letter-preview")).toContainText("Dear E2E, you start as Trainer on");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.goto("/admin/staff/templates?module=hr");
  page.once("dialog", (dialog) => { void dialog.accept(); });
  await copy.getByTestId("template-more").click(); // DOCUMENTS-TABLE: under More
  await copy.getByTestId("template-delete").click();
  await expect(copy).toHaveCount(0);
  sql(`delete from hr.sign_template_versions where template_id in (select id from hr.sign_templates where name like 'E2E letter %'); delete from hr.sign_templates where name like 'E2E letter %'`);

  // An Editor: no HRMS in the menu, the page is closed, and the database refuses.
  const editor = await createEditor("tpl-editor");
  const other = await (await browser.newContext()).newPage();
  await signInAsAdmin(other, editor.email);
  await other.goto("/admin/staff/templates");
  await expect(other).not.toHaveURL(/staff\/templates/);
  await expect(other.getByTestId("template-row")).toHaveCount(0);
  await other.goto(`/admin/staff/employees/${p.id}`);
  await expect(other.getByTestId("staff-onboarding-progress")).toHaveCount(0);
  const editorClient = await signedInClient(editor.email);
  for (const [fn, args] of [["hr_admin_templates", {}], ["hr_admin_onboarding", { p_id: p.id }], ["hr_admin_onboarding_pay_save", { p_id: p.id, p_details: {} }]] as const) {
    const { error } = await editorClient.rpc(fn, args);
    expect(error?.message ?? "").toContain("Only an administrator can do this.");
  }
});

test("Documents & Signatures: a document template with Header, Body and Footer, presets, a Word import with its fee table and [tokens], and the variable check before saving (TPL-02)", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await createAdmin("tpl02-admin");
  await signInAsAdmin(page, admin.email);
  // DOCUMENT-LIBRARY and ONE-NEW-DOCUMENT (2026-12-24): a document students sign is made from Documents › Students; the category list on Signing is gone.
  // LETTERHEAD-LATE (2026-12-29): the letterhead answer is held back until the own header and footer are written; it must not replace them.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/rpc/brand_letterhead_active*", async (route) => { await held; await route.continue(); });
  await page.goto("/admin/staff/templates?module=students");
  await page.getByTestId("template-new-document").click();
  await page.getByTestId("new-document-blank").click();
  const name = `E2E enrolment agreement ${Date.now()}`;
  await page.getByRole("combobox", { name: "Template name" }).fill(name);
  await page.getByRole("option", { name: `+ Add new: ${name}` }).click();
  // LETTERHEAD-ON-DOCUMENTS: ticked by default; this test writes its own header and footer.
  await page.getByTestId("template-use-letterhead").uncheck();
  const sections = page.getByTestId("document-sections");
  // ONE-DOCUMENT-FORM (2026-12-24): the three parts are on one page, one under the other, no tabs.
  await expect(sections.locator("[data-testid^='section-tab-']")).toHaveText([/^Header/, /^Body/, /^Footer/]);
  // One family, the one the PDF prints: no font choice that would change in the PDF.
  await expect(sections.getByLabel("Font family")).toHaveCount(0);
  await expect(sections.getByTestId("document-font")).toHaveText(["Arial", "Arial", "Arial"]);

  // Header and footer written once (source view), saved as presets.
  const setSource = async (section: "header" | "body" | "footer", html: string) => {
    await page.getByTestId(`section-tab-${section}`).click();
    await page.getByTestId(`section-editor-${section}-source`).click();
    await page.getByTestId(`section-editor-${section}-source-text`).fill(html);
    await page.getByTestId(`section-editor-${section}-source`).click();
  };
  const header = `<table style="border:none;width:100%"><tr><td style="width:50%"><strong style="font-size:14pt">Skyline Institute of Technology</strong></td><td style="text-align:right;width:50%">Level 8, 310 King Street, Melbourne VIC 3000<br>RTO 45989 | CRICOS 04114B<br>info@slit.edu.au | +61 3 9125 1661<br>https://slit.edu.au/</td></tr></table>`;
  const footer = `<p>LETTER OF OFFER AND WRITTEN AGREEMENT &nbsp; Version Oct 2024 &nbsp; Student Initial [Student Initial] &nbsp; Page [Page Number]</p><p>INDOPACIFIC GLOBAL PTY LTD T/A SKYLINE INSTITUTE OF TECHNOLOGY (SLIT) ABN: 20 643 760 721</p>`;
  const presetName = `SLIT ${Date.now()}`;
  await setSource("header", header);
  await expect(page.getByTestId("section-editor-header")).toContainText("CRICOS 04114B");
  await page.getByTestId("preset-header-name").fill(presetName);
  await page.getByTestId("preset-header-save").click();
  await expect(page.getByTestId("section-header").getByRole("status").filter({ hasText: "preset" })).toContainText(`Saved as the header preset "${presetName}"`);
  await setSource("footer", footer);
  await page.getByTestId("preset-footer-name").fill(presetName);
  await page.getByTestId("preset-footer-save").click();
  await expect(page.getByTestId("section-footer").getByRole("status").filter({ hasText: "preset" })).toContainText(`Saved as the footer preset "${presetName}"`);
  const late = page.waitForResponse((r) => r.url().includes("brand_letterhead_active"));
  release();
  await late;
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("section-editor-header")).toContainText("Level 8, 310 King Street");
  await expect(page.getByTestId("section-editor-footer")).toContainText("INDOPACIFIC GLOBAL PTY LTD");
  // Picking the preset copies it in (the header is emptied first to prove it).
  await setSource("header", "");
  page.once("dialog", (d) => void d.accept());
  await choose(page.getByTestId("preset-header"), { label: presetName });
  await expect(page.getByTestId("section-editor-header")).toContainText("Level 8, 310 King Street");
  await shot(page, "tpl02-header-preset");

  // The body from a Word document: the fee table and the tokens survive.
  await page.getByTestId("section-tab-body").click();
  await page.getByTestId("docx-input").setInputFiles({ name: "offer.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: sampleDocx() });
  const body = page.getByTestId("section-editor-body");
  await expect(body.locator("table tr")).toHaveCount(3);
  // ONE-DOCUMENT-FORM (2026-12-24): each [Variable] is one coloured label: filled from the record, or by the signer.
  await expect(body.locator("[data-bracket='Student Name']")).toHaveText("Student · Student Name");
  await expect(body.locator("[data-bracket='Guardian Name'][data-signer]")).toHaveText("Signer fills in · Guardian Name");
  await expect(body.locator("table [data-bracket='Materials Fee'][data-signer]")).toHaveCount(1);
  await expect(body.locator("td").filter({ hasText: "$14,000.00" })).toHaveCount(1);
  // A variable from the picker goes in at the cursor; it is a label too.
  await body.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Start: ");
  await page.getByTestId("section-body").getByTestId("variable-start-date").click();
  await expect(body.locator("[data-bracket='Start Date']")).toHaveCount(1);
  await expect(body).toContainText(/Start:\s.*Start Date/);
  await shot(page, "tpl02-body-docx");

  // The PDF preview shows header and footer (the PDF itself is checked by the lab's signing run and the offline tests).
  // (The test browser cannot draw pdf.js 6 pages, so the PDF the preview receives is checked instead of the canvas.)
  const previewResponse = page.waitForResponse((r) => r.url().includes("/functions/v1/document-signing") && r.request().postData()?.includes("template_preview") === true);
  await page.getByRole("button", { name: "Preview the PDF" }).click();
  const previewBody = await (await previewResponse).json() as { pdfBase64?: string; signerFields?: Array<{ type: string; label: string }> };
  expect(Buffer.from(previewBody.pdfBase64 ?? "", "base64").subarray(0, 5).toString()).toBe("%PDF-");
  expect((previewBody.signerFields ?? []).map((f) => f.label)).toEqual(expect.arrayContaining(["[Guardian Name]", "[Materials Fee]", "Student Initial"]));
  await expect(page.getByRole("heading", { name: "Template preview (PDF)" })).toBeVisible();
  await shot(page, "tpl02-preview");
  await page.getByRole("button", { name: "Close" }).last().click();

  // Saving lists what the signer will fill in, what the record fills and what is automatic; an unpaired bracket is a warning.
  await page.getByTestId("section-tab-body").click();
  await body.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Note [unfinished");
  await page.getByTestId("template-save").click();
  const check = page.getByTestId("template-variable-check");
  await expect(check.getByTestId("signer-fields")).toContainText("[Guardian Name]");
  await expect(check.getByTestId("signer-fields")).toContainText("[Materials Fee]");
  await expect(check).toContainText("[Student Name]");
  await expect(check).toContainText("[Page Number]");
  await expect(check).toContainText("[Student Initial]");
  await expect(check.getByRole("alert")).toContainText("without its pair");
  await shot(page, "tpl02-variable-check");
  await page.getByTestId("template-save-confirm").click();
  await expect.poll(() => sql(`select (header_html like '%CRICOS 04114B%') || '|' || (footer_html like '%[Student Initial]%') || '|' || bracket_variables || '|' || (body_html like '%<table>%[Materials Fee]%') || '|' || (name = title and category = 'enrolment_agreement') from hr.sign_templates where name = '${name}'`)).toBe("true|true|true|true|true");
});

/** A small .docx made here: a heading, a token Word split across a bold run, a fee table with a token in a cell. */
function sampleDocx(): Buffer {
  const r = (t: string, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const cell = (t: string) => `<w:tc><w:p>${r(t)}</w:p></w:tc>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${r("1. Fees and charges")}</w:p>`
    + `<w:p>${r("Dear ")}${r("[Student ")}${r("Name]", true)}${r(", your intake is [Intake]. Guardian: [Guardian Name].")}</w:p>`
    + `<w:tbl><w:tr>${cell("Fee item")}${cell("Amount")}</w:tr><w:tr>${cell("Tuition")}${cell("$14,000.00")}</w:tr><w:tr>${cell("Materials ([Materials Fee])")}${cell("$500.00")}</w:tr></w:tbl></w:body></w:document>`;
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/document.xml": strToU8(doc),
  }));
}

// FEES-SAFETY (owner 2026-12-10) with FEES-SAVE-AS-TYPED (owner 2026-12-13: "remove save fees"): opening a course's fees saves nothing; what a person
// types or picks saves on its own (every save logged); a course without fees is offered the suggested non-tuition fees; no tuition shows the warning; deleting a course with
// fee lines needs its code typed and a reason, and "Make inactive instead" keeps it.
test("FEES-SAFETY: opening the fees saves nothing, typed fees save by themselves, suggestion and no-tuition warning, guarded course delete with Make inactive instead", async ({ page }) => {
  const admin = await createAdmin("fees");
  sql(`update public.cms_users set rto_manager = true where auth_user_id = '${admin.id}'`);
  const tag = Date.now().toString(36).toUpperCase();
  const course = `course-e2e-fees-${tag.toLowerCase()}`, code = `ZZF${tag}`;
  sql(`insert into public.cms_courses(id, slug, code, name, status, mode, is_active) values ('${course}', '${course}', '${code}', 'ZZ Fees Safety ${tag}', 'Draft', 'Face to Face', true)`);
  sql(`insert into public.cms_course_units(id, course_id, code, name, nominal_hours, slit_hours, theory_hours, practical_hours, assessment_hours, hours_confirmed_at)
       values ('unit-e2e-fees-${tag.toLowerCase()}', '${course}', 'ZZFU1', 'ZZ fees unit', 20, 20, 10, 5, 5, now())`);
  // a finished course is active (a new one stays inactive until its setup is done): set directly for this test
  sql(`set session_replication_role = replica; update public.cms_courses set is_active = true where id = '${course}'`);
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/lms/courses?course=${encodeURIComponent(course)}`);
  await page.getByRole("tab", { name: "Fees" }).click();
  await expect(page.getByTestId("fees-no-tuition")).toHaveText("No tuition fee set: offer letters and payment plans will show $0");
  await expect(page.getByTestId("fees-suggestion")).toContainText("not saved");
  await expect(page.getByRole("button", { name: "Save fees" })).toHaveCount(0);
  await page.waitForTimeout(2500); // longer than the 0.8 s a typed fee waits: the suggested fees never save because the page was opened
  expect(sql(`select (select count(*) from public.course_fee_items where course_id = '${course}') || '|' || (select count(*) from public.lms_audit_log where action = 'course_fees_saved' and entity_id = '${course}')`).trim()).toBe("0|0");
  await page.getByRole("button", { name: "Use suggested fees" }).click();
  await expect(page.getByLabel("Material fee")).toHaveValue("1250");
  await page.getByLabel("Tuition fee").fill("15000");
  await expect.poll(() => sql(`select coalesce(sum(amount_cents), 0) from public.course_fee_items where course_id = '${course}' and item_type = 'tuition'`).trim()).toBe("1500000");
  await expect(page.getByTestId("fees-save-state")).toContainText("Saved");
  await expect(page.getByTestId("fees-no-tuition")).toHaveCount(0);
  const saves = (what: string, order: string) => sql(`select ${what} from public.lms_audit_log where action = 'course_fees_saved' and entity_id = '${course}' and actor = '${admin.id}' order by id ${order} limit 1`).trim();
  expect(saves("(before->'lines')::text", "asc")).toBe("[]"); // the first save started from no fees, the last one holds the typed tuition
  expect(saves("after->>'tuitionCents'", "desc")).toBe("1500000");
  // Delete: the dialog needs the code and a reason; Make inactive instead keeps the course and its fees.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Delete course" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("This course has 3 fee lines. Making it inactive keeps all of it.");
  const del = dialog.getByRole("button", { name: "Yes, delete everything" });
  await dialog.getByRole("textbox").first().fill(code.toLowerCase());
  await expect(del).toBeDisabled();
  await dialog.getByTestId("danger-reason").fill("ZZ e2e reason");
  await expect(del).toBeEnabled();
  await dialog.getByRole("button", { name: "Make inactive instead" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sql(`select is_active::text || '|' || (select count(*) from public.course_fee_items where course_id = '${course}') from public.cms_courses where id = '${course}'`).trim()).toBe("false|3");
  expect(sql(`select count(*) from public.lms_audit_log where action = 'course_deleted' and entity_id = '${course}'`).trim()).toBe("0");
});

test("STAFF-USERS: one list of people, each kind once; access is a separate step with a reason; no login, duplicates and an Admin without a staff record", async ({ page }) => {
  sql("update public.cms_users set status = 'Inactive' where status = 'Active'; set session_replication_role = replica; update hr.staff_profiles set status = 'inactive', first_name = 'Zz', last_name = left(id::text, 8); update public.cms_users set name = 'Zz ' || left(id, 8)");
  const admin = await createAdmin("people-admin");
  sql(`update public.cms_users set name = 'Jordan Example' where email = '${admin.email}'`);
  const add = async (first: string, last: string, login: boolean, status = "active"): Promise<string> => {
    const { email } = person("people"), id = randomUUID(), auth = login ? `'${await createAuthUser(email)}'` : "null";
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('${id}', ${auth}, '${first}', '${last}', '${email}', '${status}'); insert into hr.employment(profile_id, job_title) values ('${id}', 'Trainer') on conflict do nothing`);
    return id;
  };
  const alex = await add("Alex", "Example", true); await add("Bailey", "Example", false); await add("Casey", "Example", true); await add("Casey", "Example", false); await add("Drew", "Example", true, "inactive");
  const both = await createAdmin("people-both"); const uid = sql(`select auth_user_id from public.cms_users where email = '${both.email}'`);
  sql(`update public.cms_users set name = 'Morgan Example' where email = '${both.email}'; set session_replication_role = replica; insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, status) values ('${uid}', 'Morgan', 'Example', '${both.email}', 'active')`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/users");
  const row = (name: string) => page.getByTestId("person-row").filter({ hasText: name });
  await expect(row("Morgan Example")).toHaveCount(1); await expect(row("Morgan Example")).toContainText("Admin");
  await expect(page.getByTestId("person-row")).toHaveCount(6); // 5 staff, one of them an Admin, and the Admin without a staff record
  await expect(page.getByTestId("people-count")).toContainText("5 staff and 2 with admin access, 1 of them both: 6 people");
  await expect(row("Jordan Example")).toContainText("Not a staff member"); await expect(row("Alex Example")).toContainText("Staff only"); await expect(row("Bailey Example")).toContainText("No login");
  await pictures(page, "1-users-and-permissions");
  for (const [id, n] of [["admins", 2], ["staff", 5], ["nologin", 2], ["inactive", null], ["all", 6]] as const) { await page.getByTestId(`people-${id}`).click(); if (n !== null) await expect(page.getByTestId("person-row")).toHaveCount(n); else await expect(row("Drew Example").first()).toBeVisible(); }
  await row("Casey Example").first().getByRole("button").first().click();
  await expect(page.getByTestId("possible-duplicate")).toBeVisible();
  await pictures(page, "2-possible-duplicate");
  await page.keyboard.press("Escape");
  await row("Alex Example").getByRole("button").first().click();
  await choose(page.getByTestId("access-pick"), { value: "Editor" });
  await expect(page.getByTestId("access-save")).toBeDisabled(); // no reason yet
  await page.getByTestId("access-reason").fill("Helps with the website");
  await page.getByTestId("access-save").click();
  await expect(row("Alex Example")).toContainText("Editor");
  await expect(page.getByTestId("access-log")).toContainText("Helps with the website");
  await pictures(page, "3-person-access");
  await page.keyboard.press("Escape");
  // a new name in the staff record shows here by itself
  const client = await signedInClient(admin.email);
  expect((await client.rpc("people_counts")).data).toMatchObject({ people: 6, staff: 5, admins: 3, both: 2, noLogin: 2 });
  sql(`update hr.staff_profiles set last_name = 'Renamed' where id = '${alex}'`);
  await page.goto("/admin/staff/employees");
  await expect(page.getByTestId("people-count")).toContainText("5 active staff"); await expect(page.getByTestId("people-count")).toContainText("6 people");
  await page.goto("/admin/users"); await expect(row("Alex Renamed")).toHaveCount(1);
  // a trainer opens neither the page nor the calls
  const trainer = await signedInClient(sql(`select email from hr.staff_profiles where first_name = 'Casey' and auth_user_id is not null and status = 'active' limit 1`));
  for (const fn of ["people_list", "people_counts"]) expect((await trainer.rpc(fn)).error, fn).not.toBeNull();
  // HR-CASUAL-LEAVE (2026-12-30): an Admin who gets a staff record is Active at once, so the job type is asked with it
  await row("Jordan Example").getByRole("button").first().click(); await page.getByTestId("add-staff").click(); await expect(page.getByTestId("add-staff-save")).toBeDisabled(); await choose(page.getByTestId("add-staff-job-type"), "casual"); await page.getByTestId("add-staff-save").click();
  await expect.poll(() => sql(`select e.employment_type || ' ' || hr.casual_always(p.id) from hr.staff_profiles p join hr.employment e on e.profile_id = p.id where p.email = '${admin.email}'`)).toBe("casual true"); await page.keyboard.press("Escape");
  // an inactive or removed Admin cannot be the last one
  sql("select 1");
  expect((await client.rpc("people_access_set", { p_key: `c:${sql(`select id from public.cms_users where email = '${both.email}'`)}`, p_access: "none", p_reason: "Not needed" })).error).not.toBeNull(); // that key belongs to a staff member: s:<id>
});

/* ------------------------------------------------------------------ CHANGE-PASSWORD (owner 2026-12-24) */
const NEW_PASSWORD = "Fresh-Harbour-27";
/** The 6-digit code of an authenticator app for its key (RFC 6238). */
const totp = (secret: string): string => {
  const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};
async function staffLogin(label: string, role: string, name: string): Promise<{ email: string; id: string }> {
  const { email } = person(label), id = await createAuthUser(email), [first, last] = name.split(" ");
  sql(`set session_replication_role = replica; with p as (insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, status) values ('${id}', '${first}', '${last}', '${email}', 'active') returning id)
    insert into hr.staff_roles(profile_id, role, granted_by) select id, 'trainer', '${id}' from p where '${role}' = 'trainer'`);
  return { email, id };
}
const fillPasswords = async (page: Page, current: string, next: string, again = next) => {
  await page.getByTestId("password-current").fill(current); await page.getByTestId("password-new").fill(next); await page.getByTestId("password-again").fill(again);
};
const activity = (id: string) => sql(`select coalesce(string_agg(event, ',' order by id), '') from public.account_password_events where auth_user_id = '${id}'`);
const sectionPicture = async (page: Page, name: string) => { await page.getByTestId("password-section").scrollIntoViewIfNeeded(); await pictures(page, name); };

test.describe("own password", () => {
test.describe.configure({ mode: "default" }); // each on its own people
for (const who of ["staff", "trainer", "agent", "student", "admin"] as const) test(`CHANGE-PASSWORD: ${who} changes their own; other devices are signed out; the email and the log`, async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const name = { staff: "Alex Example", trainer: "Casey Example", agent: "Drew Example", student: "Robin Example", admin: "Jordan Example" }[who];
  const login = who === "admin" ? await createAdmin("pw-admin") : who === "staff" || who === "trainer" ? await staffLogin(`pw-${who}`, who, name) : await createStudentLogin(`pw-${who}`);
  sql(`set session_replication_role = replica; update public.cms_users set name = '${name}' where auth_user_id = '${login.id}'; update public.portal_profiles set full_name = '${name}' where auth_user_id = '${login.id}'`);
  if (who === "agent") sql(`set session_replication_role = replica; update public.agency_memberships m set role = 'agent', student_id = null from public.portal_profiles p where p.id = m.user_id and p.auth_user_id = '${login.id}'`);
  const p = { who, ...login, at: who === "admin" ? "/admin/my-account" : who === "staff" || who === "trainer" ? "/staff/profile" : "/agency/profile", home: who === "admin" ? /\/admin/ : who === "staff" || who === "trainer" ? /\/staff/ : /\/agency/ };
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } }), page = await context.newPage();
  const other = await signedInClient(p.email); // another device
  await signInThroughTheForm(page, p.email); await expect(page, p.who).toHaveURL(p.home, { timeout: 60_000 });
  if (p.who === "admin") { await page.getByRole("button", { name: /Jordan Example/ }).click(); await page.getByTestId("my-account-open").click(); await expect(page).toHaveURL(/my-account$/); } else await page.goto(p.at);
  if (who === "student") await page.getByTestId("privacy-notice").getByRole("button").last().click({ timeout: 60_000 }); // their first sign-in
  const section = page.getByTestId("password-section"), save = page.getByTestId("password-save");
  await expect(section, p.who).toContainText(p.email, { timeout: 60_000 }); await expect(section).toHaveCount(1);
  await expect(page.getByTestId("password-devices")).toContainText("signs out every other device, including Skyline Desktop");
  await expect(page.locator('[data-testid="password-rules"] [data-ok="true"]')).toHaveCount(0); await expect(page.getByTestId("password-rules")).toContainText("At least 6 characters");
  await fillPasswords(page, PASSWORD, "abc"); await expect(save).toBeDisabled(); // weak
  await fillPasswords(page, PASSWORD, "My-Skyline-1"); await expect(save).toBeDisabled();
  await fillPasswords(page, PASSWORD, PASSWORD); await expect(save).toBeDisabled(); // the same as the old one
  await fillPasswords(page, PASSWORD, NEW_PASSWORD, "Fresh-Harbour-28"); await expect(save).toBeDisabled(); // unmatched
  await page.getByRole("button", { name: "Show new password", exact: true }).click(); await expect(page.getByTestId("password-new")).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide new password", exact: true }).click();
  await fillPasswords(page, "Not-My-Password", NEW_PASSWORD); await save.click();
  await expect(page.getByTestId("password-error"), p.who).toHaveText("Your current password is not right.", { timeout: 30_000 });
  await fillPasswords(page, PASSWORD, NEW_PASSWORD); await expect(page.locator('[data-testid="password-rules"] [data-ok="true"]')).toHaveCount(4);
  if (["staff", "student", "admin"].includes(p.who)) {
    await sectionPicture(page, `pw-${p.who}`);
    await page.setViewportSize({ width: 390, height: 844 }); await sectionPicture(page, `pw-${p.who}-phone`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p.who}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await page.evaluate(() => document.documentElement.classList.add("dark")); await sectionPicture(page, `pw-${p.who}-phone-dark`);
    await page.setViewportSize({ width: 1280, height: 900 }); await sectionPicture(page, `pw-${p.who}-dark`);
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
  }
  await save.click(); await expect(page.getByTestId("password-done"), p.who).toContainText("Your password was changed", { timeout: 30_000 });
  await expect(page.getByTestId("password-current")).toHaveValue("");
  await page.reload(); await expect(section, `${p.who} stays signed in here`).toContainText(p.email, { timeout: 60_000 });
  expect((await other.auth.refreshSession()).error, `${p.who}: the other device is signed out`).not.toBeNull();
  expect((await anonClient().auth.signInWithPassword({ email: p.email, password: PASSWORD })).error, `${p.who}: the old password stops working`).not.toBeNull();
  expect((await anonClient().auth.signInWithPassword({ email: p.email, password: NEW_PASSWORD })).error, p.who).toBeNull();
  expect(activity(p.id), p.who).toBe("wrong,changed");
  const mail = await waitForHrMail(p.email, /^Your password was changed$/);
  expect(mail.text).toContain("If it was not you"); expect(JSON.stringify(mail)).not.toContain(NEW_PASSWORD); expect(JSON.stringify(mail)).not.toContain(PASSWORD);
  await context.close();
  expect(sql(`select "user" || '/' || action from public.cms_activity_log where area = 'Password and sign-in' and action = 'Changed their password' and item = '${name}' order by at desc limit 1`)).toBe(`${name}/Changed their password`);
  expect(sql(`select count(*) from public.cms_activity_log where to_jsonb(cms_activity_log)::text like '%${NEW_PASSWORD}%'`)).toBe("0");
});

test("CHANGE-PASSWORD: a screen left open elsewhere goes to sign in; Website settings links to My account; five wrong tries", async ({ page }) => {
  const admin = await createAdmin("pw-left");
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/settings"); await page.getByRole("link", { name: "My account", exact: true }).click(); await expect(page.getByTestId("password-section")).toContainText(admin.email, { timeout: 30_000 });
  await expect(page.locator('input[type="password"]')).toHaveCount(3);
  const other = await signedInClient(admin.email);
  const wrong = async () => { const r = await other.functions.invoke("account-password", { body: { action: "change", current: "nope", password: NEW_PASSWORD } }); return (await (r.error as { context: Response }).context.json()) as { code: string }; };
  for (let i = 0; i < 5; i++) expect((await wrong()).code).toBe("wrong_password");
  expect((await wrong()).code).toBe("too_many");
  await fillPasswords(page, PASSWORD, NEW_PASSWORD); await page.getByTestId("password-save").click(); await expect(page.getByTestId("password-error")).toContainText("Too many tries");
  sql(`delete from public.account_password_events where auth_user_id = '${admin.id}'`);
  // the other device changes it: this open screen notices when it is used again
  expect((await other.functions.invoke("account-password", { body: { action: "change", current: PASSWORD, password: NEW_PASSWORD } })).error).toBeNull();
  await page.waitForTimeout(31_000); await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/login\?.*reason=expired/, { timeout: 30_000 });
});

test("CHANGE-PASSWORD: the reset link, an Admin sends one without seeing it, inactive logins, and each person goes to their own portal", async ({ page }) => {
  test.setTimeout(180_000);
  const staff = await staffLogin("pw-forgot", "staff", "Sam Example"), student = await createStudentLogin("pw-forgot-student"), admin = await createAdmin("pw-sender");
  const openReset = async (email: string, password: string) => {
    const seen = (await fetch(await latestLink(email), { redirect: "manual" })).headers.get("location") ?? "";
    await page.goto(`/reset-password${seen.slice(seen.indexOf("#"))}`); await expect(page.getByRole("heading", { name: "Set your password" })).toBeVisible({ timeout: 30_000 });
    await page.locator('input[type="password"]').nth(0).fill(password); await page.locator('input[type="password"]').nth(1).fill(password); await page.getByRole("button", { name: "Save new password" }).click();
  };
  // from the section: only to the login's own email
  await signInThroughTheForm(page, staff.email); await expect(page).toHaveURL(/\/staff/, { timeout: 60_000 }); await page.goto("/staff/profile");
  await page.getByTestId("password-forgot").click(); await expect(page.getByTestId("password-done")).toContainText(staff.email, { timeout: 30_000 });
  await openReset(staff.email, NEW_PASSWORD); await expect(page.getByRole("heading", { name: "Password saved" })).toBeVisible({ timeout: 30_000 });
  await signInThroughTheForm(page, staff.email, NEW_PASSWORD); await expect(page).toHaveURL(/\/staff/, { timeout: 60_000 });
  expect(activity(staff.id)).toBe("reset_asked,set");
  // from the sign-in page, a student
  await signOutEverywhere(page); await page.goto("/forgot-password"); await page.locator('input[type="email"]').fill(student.email); await page.locator('form button[type="submit"]').click();
  await openReset(student.email, NEW_PASSWORD); await expect(page.getByRole("heading", { name: "Password saved" })).toBeVisible({ timeout: 30_000 });
  await signInThroughTheForm(page, student.email, NEW_PASSWORD); await expect(page).toHaveURL(/\/agency/, { timeout: 60_000 });
  // an Admin sends one to a staff member: no link on the screen or in the answer
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.goto("/admin/users");
  await page.getByRole("searchbox", { name: "Search people" }).fill(staff.email); await page.getByTestId("person-row").getByRole("button").first().click();
  const answer = page.waitForResponse((r) => r.url().includes("cms-admin-users") && r.request().method() === "POST");
  await page.getByTestId("person-reset").click(); await page.getByRole("button", { name: "Send reset link", exact: true }).click();
  expect(await (await answer).text()).not.toMatch(/verify|token|http/i);
  await expect(page.getByText(`Reset link sent to ${staff.email}.`)).toBeVisible({ timeout: 30_000 }); expect(activity(staff.id)).toBe("reset_asked,set,reset_sent");
  // an inactive login: neither the link nor a call
  const open = await signedInClient(staff.email, NEW_PASSWORD);
  sql(`set session_replication_role = replica; update hr.staff_profiles set status = 'inactive' where auth_user_id = '${staff.id}'`);
  await openReset(staff.email, "Another-Try-9"); await expect(page.getByText("This login is inactive, so its password cannot be changed.")).toBeVisible({ timeout: 30_000 });
  expect((await open.functions.invoke("account-password", { body: { action: "change", current: NEW_PASSWORD, password: "Another-Try-9" } })).error).not.toBeNull();
  expect((await open.auth.updateUser({ password: "Another-Try-9" })).error).not.toBeNull();
  expect((await anonClient().auth.signInWithPassword({ email: staff.email, password: "Another-Try-9" })).error).not.toBeNull();
});

test("CHANGE-PASSWORD: with two-step sign-in the code comes first; in Switch view it is locked on the screen and by a direct call", async ({ page }) => {
  test.setTimeout(180_000);
  const staff = await staffLogin("pw-mfa", "trainer", "Taylor Example"), admin = await createAdmin("pw-switch");
  await signInThroughTheForm(page, staff.email); await expect(page).toHaveURL(/\/staff/, { timeout: 60_000 }); await page.goto("/staff/profile");
  await expect(page.getByTestId("two-step")).toContainText("Two-step sign-in: Off", { timeout: 30_000 });
  await page.getByTestId("two-step-setup").click(); await page.getByTestId("mfa-enrol").click();
  const secret = (await page.getByTestId("mfa-step-up").locator("code").textContent()) ?? "";
  await page.getByTestId("mfa-code").fill(totp(secret)); await page.getByTestId("mfa-verify").click();
  await expect(page.getByTestId("two-step")).toContainText("Two-step sign-in: On", { timeout: 30_000 });
  // signed in again without the code
  await signOutEverywhere(page); await signInThroughTheForm(page, staff.email); await expect(page).toHaveURL(/\/staff/, { timeout: 60_000 }); await page.goto("/staff/profile");
  await expect(page.getByTestId("password-code-first")).toBeVisible({ timeout: 30_000 }); await expect(page.getByTestId("password-new")).toHaveCount(0);
  await pictures(page, "pw-code-first");
  const plain = await signedInClient(staff.email);
  const refused = await plain.functions.invoke("account-password", { body: { action: "change", current: PASSWORD, password: NEW_PASSWORD } });
  expect(await (refused.error as { context: Response }).context.json()).toMatchObject({ code: "mfa_required" });
  await page.waitForTimeout(30_500); // an authenticator code works once
  await page.getByTestId("mfa-code").fill(totp(secret)); await page.getByTestId("mfa-verify").click();
  await expect(page.getByTestId("password-new")).toBeVisible({ timeout: 30_000 });
  await fillPasswords(page, PASSWORD, NEW_PASSWORD); await page.getByTestId("password-save").click(); await expect(page.getByTestId("password-done")).toBeVisible({ timeout: 30_000 });

  // Switch view
  const person2 = await staffLogin("pw-viewed", "staff", "Riley Example"), adminClient = await signedInClient(admin.email);
  const { data: opened, error } = await adminClient.functions.invoke("admin-view-as", { body: { kind: "staff", userId: person2.id } }); expect(error).toBeNull();
  const viewing = anonClient(); expect((await viewing.auth.verifyOtp({ token_hash: opened.tokenHash, type: "magiclink" })).error).toBeNull();
  for (const body of [{ action: "change", current: PASSWORD, password: NEW_PASSWORD }, { action: "set", password: NEW_PASSWORD }, { action: "reset" }]) {
    const r = await viewing.functions.invoke("account-password", { body }); expect(await (r.error as { context: Response }).context.json(), body.action).toEqual({ error: "Only the person can change their own password.", code: "switch_view" });
  }
  expect((await viewing.auth.updateUser({ password: NEW_PASSWORD })).error, "straight to the sign-in service").not.toBeNull();
  expect((await anonClient().auth.signInWithPassword({ email: person2.email, password: PASSWORD })).error, "the password is as it was").toBeNull();
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email);
  await page.getByRole("button", { name: /E2E Admin/ }).click(); await page.getByTestId("switch-view").getByRole("button", { name: "Staff" }).click();
  page.once("dialog", (d) => void d.accept()); await page.getByPlaceholder("Search staff members by name or email").or(page.getByPlaceholder(/^Search .*by name or email$/)).first().fill("Riley"); await page.getByRole("button", { name: /Riley Example/ }).first().click();
  await expect(page.getByTestId("view-as-banner")).toBeVisible({ timeout: 60_000 }); await page.goto("/staff/profile");
  await expect(page.getByTestId("password-locked")).toHaveText("Only the person can change their own password.", { timeout: 30_000 });
  for (const f of ["password-current", "password-new", "password-again", "password-save"]) await expect(page.getByTestId(f)).toBeDisabled();
  await expect(page.getByTestId("password-forgot")).toHaveCount(0); await sectionPicture(page, "pw-switch-view");
  // the person themselves is not held up meanwhile
  const own = await signedInClient(person2.email); expect((await own.functions.invoke("account-password", { body: { action: "change", current: PASSWORD, password: NEW_PASSWORD } })).error).toBeNull();
});
});
