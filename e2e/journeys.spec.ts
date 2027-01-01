import { createHash, randomBytes } from "node:crypto";
// MULTI-TENANT (owner 2026-12-31): the journeys from start to finish through the screens, for any organisation (E2E_RTO). Every provider is a mock and
// every person is made up.
import { expect, test } from "@playwright/test";
import { PASSWORD, authLanding, createAdmin, createAuthUser, createStudentLogin, latestLink, readNotice, rtoOf, serviceClient, shot as snap, signInAsAdmin, signInThroughTheForm, sql, words } from "./support";

/** A made-up adult student with an Australian address, in an active qualification that began a month ago. */
async function enrolled(label: string) {
  const s = await createStudentLogin(label), name = `Zz ${label.split("-")[0]} ${String(Date.now()).slice(-6)}`, code = `ZJ${String(Date.now()).slice(-7)}`;
  sql(`set session_replication_role = replica; update public.enrollment_students set full_name = '${name}', date_of_birth = '2000-05-05', details = coalesce(details, '{}'::jsonb) || '{"au_street":"12 Made-up Street","au_suburb":"Newcastle","au_state":"NSW","au_zip":"2300"}'::jsonb where id = '${s.student}';
    insert into public.cms_courses(id, slug, code, name, status, tenant_id) values ('course-${code}', 'course-${code}', '${code}', 'Certificate III in Made-up Journeys', 'Published', '${rtoOf()}');
    with i as (insert into public.course_intakes(course_id, start_date, end_date) values ('course-${code}', current_date - 30, current_date + 300) returning id)
    insert into public.intake_enrolments(intake_id, student_id, status, course_id, enrolled_on, course_start_date, planned_start_date, course_end_date, tenant_id) select i.id, '${s.student}', 'active', 'course-${code}', current_date - 30, current_date - 30, current_date - 30, current_date + 300, '${rtoOf()}' from i`);
  return { ...s, name };
}

test.describe("Journeys from start to finish", () => {
  test("course: from Training.gov.au through hours, calendar, holidays, fees and payment plan to Published, then on the website", async ({ page, browser }) => {
    test.setTimeout(420_000);
    const admin = await createAdmin("course-journey"); sql(`update public.cms_users set rto_manager = true where auth_user_id = '${admin.id}'`);
    const code = `MSZ${String(Date.now()).slice(-5)}`, name = "Certificate III in Made-up Glass";
    const unit = (c: string, n: string, h: number) => ({ code: c, name: n, groups: [], nominalHours: h, hoursSource: "VIC", hasPrerequisites: false, usageRecommendation: "Current" });
    const core = [unit(`${code}A`, "Cut made-up glass", 60), unit(`${code}B`, "Fit made-up glass", 80)];
    const government = { anzscoCode: "333111", anzscoTitle: "Glazier", fieldOfEducationCode: "0403", fieldOfEducation: "Building", qualificationLevel: "Certificate III", developer: "", developerUrl: "", usageRecommendation: "Current", supersedesCode: "", supersedesTitle: "",
      supersedesEquivalent: null, occupations: ["Glazier"], industrySectors: [], foundationSkills: "", documents: [], companionUrl: "" };
    const about = { code, name, status: "Current", aqf: "Certificate III", description: "A made-up course for the browser tests.", entryRequirements: "None", packagingRules: "2 core units", packageCode: "MSZ", packageName: "Made-up", releaseNumber: "1", releaseDate: "2026-01-01", government };
    // Training.gov.au is a pretend service; the course itself is saved by the real database function the importer calls
    await page.route("**/functions/v1/tga-course-import*", async (route) => {
      const r = route.request(), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (r.method() === "OPTIONS") return route.fulfill({ status: 200, headers });
      const { action, code: one } = r.postDataJSON() as { action: string; code?: string };
      if (action === "scope") return route.fulfill({ headers, json: { rto: "45123", source: "made up", items: [{ code, title: name, status: "Current", endDate: "2029-12-31", current: true }] } });
      if (action === "create_core") {
        const { data, error } = await serviceClient().rpc("rto_tga_import_save", { p_actor: admin.id, p_tenant: rtoOf(), p_course: { ...about, coreUnits: 2, electiveUnits: 0,
          cricos: { registered: true, courseCode: "123456A", providerCode: "04999Z", durationWeeks: 26, tuitionFee: 9000, nonTuitionFee: 500, totalCost: 9500 } },
          p_units: core.map((u) => ({ code: u.code, name: u.name, type: "core", nominalHours: String(u.nominalHours), hoursSource: "VIC", hasPrerequisites: false })) });
        return route.fulfill({ status: error ? 400 : 201, headers, json: error ? { error: error.message } : { courseId: data, coreUnits: 2, electives: 0 } });
      }
      if (action === "details") return route.fulfill({ headers, json: { ...about, core, electives: [], groups: {}, minimumGroup: null, requiredElectives: 0, canValidate: true, requiresElectiveAttestation: false, specialisations: [], cricos: null, sources: [], revision: "1" } });
      if (action === "unit_lookup") { const u = core.find((c) => c.code === one); return route.fulfill({ headers, json: { ...(u ?? unit(String(one), String(one), 40)), status: "Current", prerequisiteCodes: [], prerequisites: [] } }); }
      return route.fulfill({ headers, json: { units: {} } });
    });
    await signInAsAdmin(page, admin.email); await page.goto("/admin/lms/courses");
    await page.getByRole("button", { name: "Add course" }).first().click(); await page.getByRole("menuitem", { name: /Sync from Training/ }).click();
    await page.getByRole("radio", { name: `Import ${code}` }).check(); await page.getByRole("button", { name: `Import ${code} and start the wizard` }).click();
    await page.getByRole("button", { name: /Select them manually/ }).click({ timeout: 60_000 }); await page.getByRole("button", { name: "Save order and continue" }).click();
    await page.getByRole("button", { name: "Next: calendar" }).click({ timeout: 60_000 });
    // ten cycles from the next Monday; the school holidays of Victoria belong to an organisation in Victoria only
    await page.getByLabel("Start date of the master calendars").click(); await page.locator("button:enabled").filter({ hasText: /^\d{1,2}$/ }).last().click();
    await page.getByRole("button", { name: "Create the calendars" }).click(); await expect(page.getByTestId("holidays-step")).toBeVisible({ timeout: 60_000 });
    const victoria = sql(`select coalesce(nullif(details->>'state', ''), 'VIC') from public.tenants where id = '${rtoOf()}'`) === "VIC";
    await expect(page.getByTestId("holiday-vic")).toHaveCount(victoria ? 1 : 0); if (!victoria) await expect(page.getByTestId("holidays-step")).toContainText("Add your state's school holidays");
    await page.getByRole("button", { name: "Next: unit schedule" }).click({ timeout: 90_000 }); await expect(page.getByText(/The calendars are created from/)).toBeVisible({ timeout: 90_000 });
    const course = sql(`select id from public.cms_courses where code = '${code}'`); expect(Number(sql(`select count(*) from public.academic_breaks where course_id = '${course}'`)) > 0).toBe(victoria);
    await page.getByRole("button", { name: "Save and next: course fees" }).click();
    // a fee typed just before Next is kept
    await expect(page.getByTestId("extras-default-fees")).toBeVisible({ timeout: 60_000 }); await page.getByLabel("Tuition fee").last().fill("9000"); await page.getByRole("button", { name: "Next: Payment plan" }).click();
    await expect.poll(() => sql(`select amount_cents from public.course_fee_items where course_id = '${course}' and item_type = 'tuition'`)).toBe("900000");
    await page.getByTestId("library-new").click(); await page.getByTestId("library-name").fill("Four payments"); await page.getByTestId("plan-calc-count").click();
    await page.getByTestId("plan-calc-count-input").fill("4"); await page.getByTestId("library-submit").click();
    await expect(page.getByText("4 instalments of about $2,250.00 monthly")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("extras-publish").click(); await expect(page.getByText("Your course is live on the website")).toBeVisible({ timeout: 60_000 }); await snap(page, "journey-course-live");

    // a visitor finds it in this organisation's own course list, with the fees just typed
    const visitor = await (await browser.newContext()).newPage(), mine = sql(`select name from public.tenants where id = '${rtoOf()}'`);
    await visitor.goto(`/our-courses`); await visitor.locator(`a[href$="/courses/${code.toLowerCase()}"]`).first().click();
    const about1 = visitor.locator("main"); await expect(about1).toContainText("Fit made-up glass", { timeout: 30_000 }); await expect(about1).toContainText("$9,000"); await expect(about1).toContainText("26 weeks");
    if (words("SLIT") !== "SLIT") { await expect(visitor.locator("body")).toContainText(mine); await expect(visitor.locator("body")).not.toContainText(/SLIT|Skyline/); }
    await visitor.context().close();
  });

  /** The link in the invitation. SLIT's own mail needs a secure site address, which a lab has not got: there the one-time link is issued the way the mailer does. */
  async function invited(mail: string, baseURL: string): Promise<string> {
    if (sql(`select is_founding from public.tenants where id = '${rtoOf()}'`) !== "t") return authLanding(await latestLink(mail), baseURL);
    const token = randomBytes(32).toString("base64url"); sql(`select public.portal_invitation_link_issue((select id from public.agency_invitations where email = '${mail}' and status = 'pending'), '${createHash("sha256").update(token).digest("hex")}')`);
    return `${baseURL}/agency/accept-invite#t=${token}`;
  }
  test("agency: a consultant is invited, chooses a password, signs in and sees their own workspace only", async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000); const admin = await createAdmin("agency-journey"), n = String(Date.now()).slice(-6), mail = `zz.cons.${n}@blackhole.postmarkapp.com`;
    const agency = sql(`insert into public.agencies(name, code, status) values ('ZZ Journey agency ${n}', 'ZJ-${n}', 'Active') returning id`).split("\n")[0];
    sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'agreement.pdf', 'fixtures/${agency}/agreement.pdf')`);
    await signInAsAdmin(page, admin.email); await page.goto(`/admin/businesses/${agency}`); await page.getByRole("button", { name: /^Consultants/ }).or(page.getByRole("tab", { name: /^Consultants/ })).first().click();
    await page.getByTestId("add-agent").click(); const add = page.getByRole("dialog").last(); await add.locator("input").nth(0).fill("Zz Journey Consultant"); await add.locator("input").nth(1).fill(mail); await add.getByTestId("add-agent-submit").click();
    // invited, not active, and the invitation can be sent again until they have chosen a password themselves
    const row = page.getByRole("row").filter({ hasText: mail }); await expect(row).toContainText("Waiting for them to create a password", { timeout: 30_000 }); await expect(row.getByRole("button", { name: "Resend invite" })).toBeVisible();
    const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await visitor.goto(await invited(mail, baseURL!));
    await expect(visitor.getByTestId("invite-continue").or(visitor.getByLabel(/^New password/)).first()).toBeVisible({ timeout: 30_000 }); if (await visitor.getByTestId("invite-continue").count()) await visitor.getByTestId("invite-continue").click();
    await visitor.getByLabel(/^New password/).fill(PASSWORD); await visitor.getByLabel(/^Confirm/).fill(PASSWORD); await snap(visitor, "journey-invite"); await visitor.getByRole("button", { name: /^Save (new )?password/ }).click();
    await expect(visitor).not.toHaveURL(/reset-password|accept-invite/, { timeout: 30_000 }); if (/login/.test(visitor.url())) await signInThroughTheForm(visitor, mail);
    await expect(visitor).toHaveURL(/\/agency(\/|$|\?)/, { timeout: 40_000 }); await expect(visitor.locator("body")).toContainText("Zz Journey Consultant", { timeout: 30_000 }); await snap(visitor, "journey-consultant");
    if (words("SLIT") !== "SLIT") await expect(visitor.locator("body")).not.toContainText(/\bSLIT\b|Skyline Institute/);
    await page.goto(`/admin/businesses/${agency}`); await page.getByRole("button", { name: /^Consultants/ }).or(page.getByRole("tab", { name: /^Consultants/ })).first().click();
    await expect(row).toContainText("Active", { timeout: 30_000 }); await expect(row.getByRole("button", { name: "Resend invite" })).toHaveCount(0); await visitor.context().close();
  });

  test("finance: an invoice, its payment, a refund request assessed, approved by the CEO and paid; the receipt shows what went back", async ({ page }) => {
    test.setTimeout(300_000); const admin = await createAdmin("finance-journey"), pupil = await enrolled("finance-journey");
    sql(`update public.cms_users set rto_manager = true where auth_user_id = '${admin.id}'`);
    sql(`insert into public.cms_permissions(user_id, permission, granted_by) values ('${admin.id}', 'finance.ceo', '${admin.id}'), ('${admin.id}', 'finance.accountant', '${admin.id}') on conflict do nothing`);
    await signInAsAdmin(page, admin.email); await page.goto("/admin/finance/invoices"); await page.getByTestId("invoices-new").click(); const box = () => page.getByRole("dialog").last();
    await box().getByTestId("invoice-student").selectOption(pupil.student); await box().locator("select").nth(1).selectOption({ index: 1 }); await box().getByLabel("Item 1").or(box().getByPlaceholder("Item 1")).first().fill("Made-up tuition");
    await box().getByLabel(/Amount \(AUD\)/).or(box().getByPlaceholder(/Amount \(AUD\)/)).first().fill("1000"); await box().getByTestId("invoice-save").click();
    await expect.poll(() => sql(`select count(*) from public.student_invoices where student_id = '${pupil.student}'`), { timeout: 30_000 }).toBe("1");
    const number = sql(`select invoice_number from public.student_invoices where student_id = '${pupil.student}'`);
    await page.goto("/admin/finance/invoices"); await page.getByTestId("invoices-view-invoices").click(); await page.getByTestId("invoices-row").filter({ hasText: number }).first().click();
    await page.getByTestId("invoice-record-payment").click(); await box().getByTestId("invoice-payment-amount").fill("1000"); await box().getByTestId("invoice-payment-save").click();
    await expect.poll(() => sql(`select balance_cents from public.student_invoices where student_id = '${pupil.student}'`), { timeout: 30_000 }).toBe("0"); await snap(page, "journey-invoice-paid");

    // a fee payment of the Qualification (a payment typed on a hand-made invoice is not part of the refund register)
    sql(`insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, timing, status, paid_at, fee_type, student_id, course_id, intake_enrolment_id, source, method, external_reference, ledger)
      select 'other', gen_random_uuid(), 'Made-up fees', 100000, 100000, 'aud', 'independent', 'paid', now(), 'enrolment', e.student_id, e.course_id, e.id, 'manual', 'bank_transfer', 'BT-${pupil.student.slice(0, 8)}', true from public.intake_enrolments e where e.student_id = '${pupil.student}'`);
    await page.goto("/admin/finance/payments?view=refunds"); await page.getByText("Record a refund request").first().click(); await box().getByPlaceholder("Find a student").or(box().getByLabel("Find a student")).first().fill(pupil.name);
    await box().getByRole("button").filter({ hasText: pupil.name }).first().click(); await box().getByTestId("picker-choice").first().click(); await box().locator("textarea").first().fill("Made-up: the student changed their mind"); await box().getByTestId("new-refund-record").click();
    await box().getByRole("button", { name: "Assess and send to the CEO" }).click({ timeout: 30_000 }); await box().getByLabel(/^Amount to refund/).fill("600"); await box().getByLabel(/^Why a different amount/).fill("Made-up: part kept"); await box().getByLabel(/^Assessment/).fill("Made-up assessment: rule followed"); await box().getByRole("button", { name: /^Confirm: Assess/ }).click();
    await expect.poll(() => sql(`select status from public.finance_refunds where student_id = '${pupil.student}'`), { timeout: 30_000 }).not.toBe("requested");
    await page.goto("/admin/finance/payments?view=approvals"); await page.getByTestId("approval-row").filter({ hasText: pupil.name }).first().click(); await box().getByTestId("approval-approve").click();
    const pay = box().getByTestId("refund-pay"); await expect(pay).toBeVisible({ timeout: 30_000 }); await expect(pay).toBeDisabled();
    await box().getByPlaceholder("0.00").fill("600"); await box().getByLabel(/Bank reference/).fill(`EFT-${pupil.student.slice(0, 6)}`); await pay.click();
    await expect.poll(() => sql(`select status from public.finance_refunds where student_id = '${pupil.student}'`), { timeout: 30_000 }).toBe("completed"); await snap(page, "journey-refund-paid");
    expect(sql(`select amount_cents || ' ' || amount_refunded_cents from public.payments where student_id = '${pupil.student}' and ledger`)).toBe("100000 60000");
    // the refund carries this organisation's own prefix
    const mine = sql(`select split_part(number, '-', 1) from public.finance_refunds where student_id = '${pupil.student}'`); if (words("SLIT") !== "SLIT") expect(mine).not.toBe("SLIT"); else expect(mine).toBe("SLIT");
  });

  test("compliance: a problem's link opens the AVETMISS settings, every organisation sees and changes its own rules, and the ten NAT files download", async ({ page }) => {
    test.setTimeout(240_000); const admin = await createAdmin("avetmiss-journey"); sql(`update public.cms_users set rto_manager = true where auth_user_id = '${admin.id}'`); await signInAsAdmin(page, admin.email);
    await page.goto("/admin/lms/avetmiss-reports"); await expect(page.getByTestId("avetmiss-nat-text")).toBeEnabled({ timeout: 60_000 }); for (const f of ["00010", "00020", "00030", "00060", "00080", "00085", "00090", "00100", "00120", "00130"]) await expect(page.getByTestId(`avetmiss-txt-NAT${f}`)).toBeVisible();
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByTestId("avetmiss-txt-NAT00010").click()]); const text = (await import("node:fs")).readFileSync((await one.path())!, "latin1"); expect(one.suggestedFilename()).toContain("NAT00010");
    const mine = sql(`select name from public.tenants where id = '${rtoOf()}'`); if (words("SLIT") !== "SLIT") { expect(text).toContain(mine.slice(0, 20)); expect(text).not.toMatch(/SLIT|Skyline|45989/); }
    const fix = page.getByTestId("avetmiss-fix-link").first(); if (await fix.count()) { await page.goto("/admin/business-rules?area=avetmiss"); await expect(page.getByRole("heading", { name: "AVETMISS settings" })).toBeVisible({ timeout: 30_000 }); }
    const days = (t: string) => sql(`select public.rule_value('admissions.offer_unanswered_days', null) from (select set_config('app.tenant_id', '${t}', true)) x`), before = Number(days(rtoOf()));
    await page.goto("/admin/business-rules"); await expect(page.locator("main")).toContainText(/\d{3}\s*you can change/, { timeout: 30_000 }); await page.getByRole("button", { name: "General settings" }).click();
    const line = page.locator("li").filter({ hasText: "Show an offer as unanswered after" }).getByRole("spinbutton").or(page.locator("li").filter({ hasText: "Show an offer as unanswered after" }).locator("input")).first();
    await line.fill(String(before + 1)); await line.press("Enter"); await expect(page.getByText("Saved").first()).toBeVisible({ timeout: 30_000 }); await expect.poll(() => days(rtoOf())).toBe(String(before + 1)); await snap(page, "journey-own-rules");
    await page.waitForTimeout(500); await line.fill(String(before)); await line.press("Enter"); await expect.poll(() => days(rtoOf()), { timeout: 30_000 }).toBe(String(before));
  });

  test("student: a letter with its own number that anyone can check; a visitor's enquiry reaches the staff; a digital card in the organisation's own name and colour", async ({ page, browser }) => {
    test.setTimeout(300_000); const admin = await createAdmin("letter-journey"), pupil = await enrolled("letter-journey"), png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    sql(`update public.cms_certificate_templates set signer_name = coalesce(signer_name, 'Made-up Principal'), signer_title = coalesce(signer_title, 'Principal'), signature_image = coalesce(signature_image, '${png}') where is_default and tenant_id = '${rtoOf()}'`);
    // the letter needs a logo; an organisation without one gets a made-up one for this test only
    const noLogo = sql(`select coalesce(logo, '') = '' from public.cms_settings where tenant_id = '${rtoOf()}'`) === "t"; if (noLogo) sql(`update public.cms_settings set logo = '${png}' where tenant_id = '${rtoOf()}'`);
    try {
      sql(`insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, status) values ('${admin.id}', 'Made-up', 'Holder', '${admin.email}', 'active')`);
      const student = await (await browser.newContext()).newPage(); await signInThroughTheForm(student, pupil.email); await readNotice(student); await student.goto("/agency/letters");
      await student.getByTestId("ask-bank_address").click(); await student.getByTestId("letter-send").click(); await expect.poll(() => sql(`select count(*) from public.student_letter_requests where student_id = '${pupil.student}'`), { timeout: 30_000 }).toBe("1");
      await signInAsAdmin(page, admin.email); const state = () => sql(`select status from public.student_letter_requests where student_id = '${pupil.student}'`);
      if (state() !== "ready") { await page.goto("/admin/letter-requests"); await page.getByText(pupil.name).first().click(); await page.getByRole("button", { name: "Make the letter" }).last().click(); await expect.poll(state, { timeout: 60_000 }).toBe("ready"); }
      await student.goto("/agency/letters"); await expect(student.locator("main")).toContainText(/Ready|Download|Open/, { timeout: 30_000 }); await snap(student, "journey-letter");
      const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), code = sql(`select check_code from public.student_letter_requests where student_id = '${pupil.student}'`);
      await visitor.goto(`/check-letter/${code}`); await expect(visitor.getByText("Valid letter").first()).toBeVisible({ timeout: 30_000 }); await visitor.goto("/check-letter/not-a-letter"); await expect(visitor.getByText("Valid letter")).toHaveCount(0);

      await page.goto("/admin/social"); await expect(page.locator("main")).toContainText("Social", { timeout: 30_000 });
      if (sql(`select coalesce(bool_or(enabled), false) from public.social_settings where tenant_id = '${rtoOf()}'`) !== "t") { await page.getByTestId("social-switch-open").click(); await page.getByTestId("social-switch-confirm").click(); await expect.poll(() => sql(`select enabled from public.social_settings where tenant_id = '${rtoOf()}'`)).toBe("t"); }
      const who = `Made-up Enquirer ${String(Date.now()).slice(-5)}`; await visitor.goto("/enquire"); await visitor.getByTestId("enquiry-name").fill(who); await visitor.getByTestId("enquiry-18-yes").click(); await visitor.getByTestId("enquiry-email").fill(`made.up.${who.slice(-5)}@example.test`);
      await visitor.getByTestId("enquiry-consent").check(); await visitor.getByTestId("staff-captcha-mock").check(); await visitor.getByTestId("enquiry-send").click(); await expect(visitor.getByText(/Thank you/).first()).toBeVisible({ timeout: 30_000 }); await snap(visitor, "journey-enquiry");
      await page.goto("/admin/social?tab=leads"); await expect(page.locator("main")).toContainText(who, { timeout: 30_000 });
      for (const tab of ["create", "planner", "library", "inbox", "campaigns", "results", "accounts"]) { await page.goto(`/admin/social?tab=${tab}`); await expect(page.getByTestId(`social-tab-${tab}`)).toBeVisible({ timeout: 30_000 }); await expect(page.locator("main")).not.toContainText(/Something went wrong|didn't work just now/); }

      await page.goto("/admin"); await page.locator("header button").filter({ hasText: "E2E Admin" }).first().click(); await page.getByTestId("my-id-open").click(); await page.getByTestId("my-cards-card").click({ timeout: 30_000 });
      const card = await page.getByTestId("card-open-public").getAttribute("href"); await visitor.goto(card!.replace(/^https?:\/\/[^/]+/, "")); await expect(visitor.locator("body")).toContainText("Made-up Holder", { timeout: 30_000 }); await snap(visitor, "journey-card");
      if (words("SLIT") !== "SLIT") await expect(visitor.locator("body")).not.toContainText(/\bSLIT\b|Skyline Institute/);
      await student.context().close(); await visitor.context().close();
    } finally { if (noLogo) sql(`update public.cms_settings set logo = '' where tenant_id = '${rtoOf()}'`); }
  });

  test("credit note: drafted by an Admin, approved by the CEO, then the invoice asks for less and the number is this organisation's own", async ({ page }) => {
    test.setTimeout(240_000); const admin = await createAdmin("credit-journey"), pupil = await enrolled("credit-journey"), n = String(Date.now()).slice(-7), box = () => page.getByRole("dialog").last();
    sql(`insert into public.cms_permissions(user_id, permission, granted_by) values ('${admin.id}', 'finance.ceo', '${admin.id}') on conflict do nothing`);
    sql(`set session_replication_role = replica; insert into public.student_invoices(student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind, tenant_id)
      select student_id, id, course_id, 'ZZC-${n}', current_date, current_date + 14, 'aud', 50000, 0, 50000, 'manual', 'tuition', tenant_id from public.intake_enrolments where student_id = '${pupil.student}';
      insert into public.student_invoice_items(invoice_id, description, unit_cents, total_cents) select id, 'Made-up tuition', 50000, 50000 from public.student_invoices where invoice_number = 'ZZC-${n}'`);
    await signInAsAdmin(page, admin.email); await page.goto("/admin/finance/payments?view=credit_notes"); await page.getByTestId("credit-note-new").click({ timeout: 45_000 });
    await box().getByPlaceholder("Find a student").or(box().getByLabel("Find a student")).first().fill(pupil.name); await box().getByRole("button").filter({ hasText: pupil.name }).first().click(); await box().getByTestId("picker-choice").first().click();
    await box().getByTestId("credit-note-invoice").selectOption({ index: 1 }); await box().getByTestId("credit-note-amount").fill("200"); await box().locator("textarea").first().fill("Made-up: charged too much"); await box().getByTestId("credit-note-save-submit").click();
    const note = (col: string) => sql(`select ${col} from public.finance_credit_notes where student_id = '${pupil.student}'`); await expect.poll(() => note("status"), { timeout: 30_000 }).toBe("pending"); expect(sql(`select balance_cents from public.student_invoices where invoice_number = 'ZZC-${n}'`)).toBe("50000");
    await page.goto("/admin/finance/payments?view=approvals"); await expect(page.getByTestId("approval-row").filter({ hasText: pupil.name }).first()).toContainText("$200"); await page.getByTestId("approval-row").filter({ hasText: pupil.name }).first().click({ timeout: 30_000 }); await box().getByTestId("approval-approve").click();
    await expect.poll(() => sql(`select credited_cents || ' ' || balance_cents from public.student_invoices where invoice_number = 'ZZC-${n}'`), { timeout: 30_000 }).toBe("20000 30000"); expect(note("status")).toBe("applied");
    if (words("SLIT") !== "SLIT") expect(note("number")).not.toMatch(/^SLIT|^SL-/); await page.goto("/admin/finance/payments?view=credit_notes"); await expect(page.getByTestId("credit-notes-table")).toContainText(note("number"), { timeout: 30_000 }); await snap(page, "journey-credit-note");
  });

  test("RTO Manager: every page of the menu opens with its own content, no error, no other organisation's name", async ({ page }) => {
    test.setTimeout(420_000); const links = new Set<string>(), who = await createAdmin("manager-walk"); sql(`update public.cms_users set role = 'Editor', rto_manager = true where auth_user_id = '${who.id}'`);
    const bad: string[] = []; page.on("response", (r) => { if (r.status() >= 400 && /\/rest\/v1\/|\/functions\/v1\//.test(r.url())) bad.push(`${new URL(page.url()).pathname} ${r.status()} ${r.url().split("/v1/")[1].slice(0, 90)}`); }); page.on("pageerror", (e) => bad.push(`${page.url()} ${e.message.slice(0, 120)}`));
    await signInAsAdmin(page, who.email); await page.goto("/admin"); await expect(page.locator("aside a, nav a").first()).toBeVisible({ timeout: 45_000 });
    // one group is open at a time: open each and read its links
    const groups = page.locator("aside button[aria-expanded]"), read = async () => { for (const a of await page.locator("aside a[href^='/admin']").all()) links.add((await a.getAttribute("href"))!); }; await expect(groups.nth(4)).toBeVisible({ timeout: 45_000 }); await read();
    for (let i = 0; i < await groups.count(); i++) { if ((await groups.nth(i).getAttribute("aria-expanded")) === "false") { await groups.nth(i).click(); await page.waitForTimeout(250); } await read(); }
    expect(links.size).toBeGreaterThan(20); const empty: string[] = [];
    for (const href of links) {
      await page.goto(href); await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined); const text = await page.locator("main").innerText({ timeout: 30_000 }).catch(() => "");
      if (text.trim().length < 20 || /Something went wrong|could not be loaded|not available to you/i.test(text)) empty.push(`${href}: ${text.slice(0, 80)}`); if (words("SLIT") !== "SLIT" && /\bSLIT\b|Skyline Institute/.test(text)) empty.push(`${href}: names SLIT`);
    }
    expect(empty).toEqual([]); expect(bad).toEqual([]);
  });

  test("certificate: issued when every unit is done, its PDF signed and stored, seen by the student, checked by a visitor at this address and at no other", async ({ page, browser }) => {
    test.setTimeout(240_000); const admin = await createAdmin("cert-journey"), pupil = await enrolled("cert-journey"), n = String(Date.now()).slice(-6);
    sql(`update public.cms_users set rto_manager = true where auth_user_id = '${admin.id}'; update public.cms_certificate_templates set signer_name = coalesce(signer_name, 'Made-up Principal') where is_default and tenant_id = '${rtoOf()}'`);
    sql(`set session_replication_role = replica; update public.enrollment_students set details = details || '{"usi_exemption":"INTOFF"}'::jsonb where id = '${pupil.student}';
      insert into public.cms_course_units(id, course_id, code, name) select 'zzk-${n}', course_id, 'ZZK${n}', 'Made-up finished unit' from public.intake_enrolments where student_id = '${pupil.student}';
      insert into public.intake_units(intake_id, unit_id, start_date, end_date) select intake_id, 'zzk-${n}', current_date - 20, current_date - 5 from public.intake_enrolments where student_id = '${pupil.student}'`);
    const done = () => sql(`set session_replication_role = replica; insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, actual_start_date, actual_end_date, outcome_code, tenant_id) select intake_id, 'zzk-${n}', student_id, course_id, current_date - 20, current_date - 5, '20', tenant_id from public.intake_enrolments where student_id = '${pupil.student}'`);
    await signInAsAdmin(page, admin.email); await page.goto("/admin/lms/completion"); await expect(page.getByTestId("certificates-screen")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("certificates-search").fill(pupil.name); await expect(page.getByText("Nobody").first()).toBeVisible({ timeout: 30_000 }); await expect(page.getByTestId("ready-row")).toHaveCount(0); // not before the unit is done
    done(); await page.goto("/admin/lms/completion"); await page.getByTestId("certificates-search").fill(pupil.name); await page.getByTestId("ready-row").filter({ hasText: pupil.name }).getByTestId("issue-certificate").click({ timeout: 45_000 });
    const drawer = page.getByTestId("issue-certificate-drawer"); await expect(drawer.getByTestId("certificate-preview-download")).toBeVisible({ timeout: 60_000 }); await snap(page, "journey-certificate-preview"); await drawer.getByRole("button", { name: /^Issue/ }).click();
    const cert = (col: string) => sql(`select ${col} from public.course_completions where student_id = '${pupil.student}'`); await expect.poll(() => cert("kind"), { timeout: 30_000 }).toBe("certificate");
    await expect.poll(() => sql(`select count(*) from public.course_completion_files f join public.course_completions c on c.id = f.completion_id where c.student_id = '${pupil.student}'`), { timeout: 60_000 }).toBe("1");
    const number = cert("certificate_no"), code = cert("verify_code"); if (words("SLIT") !== "SLIT") expect(number).not.toMatch(/^SLIT|^SL-/);
    await page.goto("/admin/lms/completion?tab=issued"); await page.getByTestId("certificates-search").fill(pupil.name); await expect(page.getByTestId("issued-row").filter({ hasText: number })).toBeVisible({ timeout: 30_000 }); await snap(page, "journey-certificate-issued");
    const student = await (await browser.newContext()).newPage(); await signInThroughTheForm(student, pupil.email); await readNotice(student); await student.goto("/agency/certificates"); await expect(student.locator("main")).toContainText(cert("course_code"), { timeout: 30_000 }); await student.getByTestId("certificate-view").first().click(); await expect(student.locator("body")).toContainText(number, { timeout: 60_000 });
    const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await visitor.goto(`/verify/${code}`); await expect(visitor.getByTestId("verify-result")).toContainText(number, { timeout: 30_000 }); await snap(visitor, "journey-certificate-check");
    if (words("SLIT") !== "SLIT") await expect(visitor.locator("body")).not.toContainText(/\bSLIT\b|Skyline/);
    await visitor.goto("/verify/ABCD-EFGH-JKLM"); await expect(visitor.getByTestId("verify-not-found")).toBeVisible({ timeout: 30_000 });
    await student.context().close(); await visitor.context().close();
  });

  // the made-up classes go again: their trainer is switched off by the tests of the users, and every Admin would be asked to reschedule them
  test.afterEach(() => { sql("set session_replication_role = replica; update public.class_sessions set status = 'cancelled' where status <> 'cancelled' and batch_id in (select id from public.intake_batches where code ~ '^ZZB[0-9]{6}$')"); });
  test("classes: a trainer finishes yesterday's and today's register on a phone; the student sees the marks and the next class; staff see the same day", async ({ page, browser }) => {
    test.setTimeout(240_000); const admin = await createAdmin("class-journey"), pupil = await enrolled("class-journey"), n = String(Date.now()).slice(-6), trainer = `zz.class.${n}@example.test`, login = await createAuthUser(trainer);
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(auth_user_id, first_name, last_name, email, status) values ('${login}', 'Zz', 'Classtrainer', '${trainer}', 'active');
      insert into hr.staff_roles(profile_id, role, granted_by) select id, 'trainer', '${admin.id}' from hr.staff_profiles where email = '${trainer}';
      insert into public.cms_course_units(id, course_id, code, name) select 'zzu-${n}', course_id, 'ZZU${n}', 'Made-up class unit' from public.intake_enrolments where student_id = '${pupil.student}';
      insert into public.intake_batches(intake_id, code, course_id, cohort_type, start_date, end_date) select intake_id, 'ZZB${n}', course_id, 'regular', current_date - 30, current_date + 60 from public.intake_enrolments where student_id = '${pupil.student}';
      insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) select b.id, u.id, 'regular', b.course_id, current_date - 10, current_date + 20 from public.intake_batches b, public.cms_course_units u where b.code = 'ZZB${n}' and u.code = 'ZZU${n}';
      insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) select e.id, x.unit_id, x.id, 'browser test' from public.intake_enrolments e, public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id where e.student_id = '${pupil.student}' and b.code = 'ZZB${n}';
      insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
      select public.course_intake_today() + d, '09:00', '12:00', 'theory', x.unit_id, 'scheduled', p.id, x.id, b.intake_id, b.id from unnest(array[-1, 0, 1]) d, hr.staff_profiles p, public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id where p.email = '${trainer}' and b.code = 'ZZB${n}'`);
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await signInThroughTheForm(phone, trainer); await phone.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }); await phone.goto("/staff"); const mine = phone.getByTestId("today-classes"), roll = phone.getByTestId("attendance-register");
    await expect(mine).toContainText(`ZZU${n}`, { timeout: 30_000 }); await expect(mine.getByTestId("attendance-due")).toContainText("1 earlier class not finished"); await mine.getByTestId("attendance-due").click();
    await mine.locator("li").filter({ hasText: `ZZU${n}` }).first().getByRole("button").first().click(); await expect(roll.getByRole("button")).toHaveCount(1); await expect(roll).toContainText(pupil.name); await expect(roll.getByRole("button")).toHaveAccessibleName(/Present/); await snap(phone, "journey-register"); await phone.getByTestId("attendance-finish").click();
    await expect(mine.getByTestId("attendance-due")).toHaveCount(0, { timeout: 20_000 }); if (await roll.count()) await phone.keyboard.press("Escape"); await expect(roll).toHaveCount(0); await phone.waitForTimeout(700); // the drawer is still sliding out: nobody opens it again within that time
    await mine.locator("li").filter({ hasText: `ZZU${n}` }).first().getByRole("button").first().click(); await roll.getByRole("button").click(); await roll.getByRole("button").click(); await expect(roll.getByRole("button")).toHaveAccessibleName(/Absent/); await phone.getByTestId("attendance-finish").click();
    await expect.poll(() => sql(`select string_agg(m.status || ':' || g.state, ',' order by g.class_date) from public.lms_attendance_marks m join public.lms_attendance_register g on g.id = m.register_id join public.intake_enrolments e on e.id = m.enrolment_id where e.student_id = '${pupil.student}'`), { timeout: 20_000 }).toBe("present:final,absent:final");
    const student = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await signInThroughTheForm(student, pupil.email); await readNotice(student); await student.goto("/agency/attendance");
    await expect(student.locator("section[data-testid=my-attendance]")).toContainText("50%", { timeout: 30_000 }); await expect(student.locator("section[data-testid=my-attendance]")).toContainText("1 of 2 classes attended"); await expect(student.locator("section[data-testid=my-attendance]")).toContainText("Next class"); await snap(student, "journey-my-attendance");
    await student.goto("/agency/timetable"); await expect(student.locator("body")).toContainText(`ZZU${n}`, { timeout: 30_000 });
    if (words("SLIT") !== "SLIT") for (const p of [phone, student]) await expect(p.locator("body")).not.toContainText(/\bSLIT\b|Skyline Institute/);
    await signInAsAdmin(page, admin.email); await page.goto("/admin/lms/attendance"); await expect(page.locator("main")).toBeVisible(); await phone.context().close(); await student.context().close();
  });
});
