import { expect, test } from "@playwright/test";
import { E2E_PORT } from "./env";
import { choose, createAdmin, createStudentLogin, createAuthUser, inDays, person, signInAsAdmin, signInThroughTheForm, signOutEverywhere, sql, words } from "./support";

// QUALIFICATION (20261128003517): an application marked Enrolled gets its Qualification (Tentative, CoE copied); staff see it in
// LMS › Qualification / Enrolment, on the student's Qualification tab and on the application; they defer it (reason + resume date) and
// the CoE student's "Report in PRISMS within 14 days" task appears.
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one

const tag = Date.now().toString(36).toUpperCase();
const ids = { course: `course-zzq-${tag}`, unit: `unit-zzq-${tag}` };
// COURSE-END-DATE: a course without a number of weeks cannot be enrolled: the made-up courses are 52 weeks unless they say otherwise.
test.beforeAll(() => { sql("alter table public.cms_courses alter column duration set default '52 weeks'"); });

test("an Enrolled application's Qualification: list, detail, defer with a PRISMS task, student tab and application card", async ({ page }) => {
  const admin = await createAdmin("qual-admin");
  // Fixture: a published course with one unit and an intake starting later, a student with an application (CoE issued).
  const out = sql(`
    insert into public.agencies(name, code) values ('ZZ Qualification Agency ${tag}', 'ZZQ-${tag}') returning id;
  `);
  const agency = out.split("\n")[0];
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) select a.id, 'agent_agreement', 'fixture.pdf', 'fixtures/' || a.id || '/agreement.pdf' from public.agencies a where a.id = '${agency}' and a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'none';`);
  const student = sql(`
    insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', 'Zz Quentin', 'zz.quentin.${tag}@blackhole.postmarkapp.com') returning id;
  `).split("\n")[0];
  sql(`
    update public.enrollment_students set sex_code = 'M', birth_country_code = '1101', home_language_code = '1201', indigenous_status_code = '4',
      school_level_code = '12', school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N',
      details = coalesce(details, '{}'::jsonb) || '{"first_name": "Zz", "last_name": "Quentin", "dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC"}'::jsonb
     where id = '${student}';
    insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
      values ('${ids.course}', 'zzq-${tag.toLowerCase()}', 'ZZQ${tag.slice(-4)}', 'ZZ Qualification Course', 'Draft', 'Face to Face', '0403', '331212', 'Certificate III');
    insert into public.cms_course_units(id, course_id, code, name) values ('${ids.unit}', '${ids.course}', 'ZZQU${tag.slice(-4)}', 'Work safely');
  `);
  const intake = sql(`insert into public.course_intakes(course_id, start_date, end_date, label) values ('${ids.course}', '${inDays(40)}', '${inDays(300)}', 'ZZ later') returning id;`).split("\n")[0];
  sql(`
    insert into public.intake_units(intake_id, unit_id, start_date, end_date) values ('${intake}', '${ids.unit}', '${inDays(40)}', '${inDays(300)}');
    insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment) values ('${ids.course}', null, 'tuition', 'Tuition fee', 230000, 'gst_free');
    update public.cms_courses set status = 'Published' where id = '${ids.course}';
  `);
  const app = sql(`
    insert into public.enrollment_applications(agency_id, student_id, student_name, student_email, status, data, reference)
      values ('${agency}', '${student}', 'Zz Quentin', 'zz.quentin.${tag}@blackhole.postmarkapp.com', 'draft', '{"values": {"study_reason": "12"}}', 'ZZ-Q-${tag}') returning id;
  `).split("\n")[0];
  sql(`
    begin;
    insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id) values ('${app}', '${ids.course}', 'ZZQ', 'ZZ Qualification Course', '${intake}');
    set local session_replication_role = replica;
    update public.enrollment_applications set status = 'coe_issued' where id = '${app}';
    insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, document_number, issue_date)
      values (gen_random_uuid(), '${app}', 'coe', 'coe.pdf', 8, encode(sha256('%PDF-coe'::bytea), 'hex'), '%PDF-coe'::bytea, 'E${tag.slice(-7)}', current_date);
    set local session_replication_role = origin;
    update public.enrollment_applications set status = 'enrolled' where id = '${app}';
    commit;
  `);
  const qid = sql(`select id from public.intake_enrolments where application_id = '${app}'`);
  expect(qid).toMatch(/^[0-9a-f-]{36}$/);
  expect(sql(`select status from public.intake_enrolments where id = '${qid}'`)).toBe("tentative");
  await signInAsAdmin(page, admin.email);
  // The former Qualifications URL opens Students with the existing filter (STUDENTS-ONE-LIST: one list, one student page).
  await page.goto("/admin/qualifications?status=tentative");
  await expect(page).toHaveURL(/\/admin\/students\?status=tentative$/);
  const row = page.getByTestId("students-row").filter({ hasText: `ZZQ${tag.slice(-4)}` });
  await expect(row).toContainText("Tentative");
  await row.getByText("Zz Quentin").first().click(); // the middle of the row is the status menu
  // STUDENT-PANEL (owner, 2026-12-04): the student opens in the panel over the list.
  await expect(page).toHaveURL(new RegExp(`/admin/students\\?status=tentative&student=${student}&enrolment=${qid}$`));
  await expect(page.getByTestId("student-panel")).toBeVisible();
  await expect(page.getByTestId("qualification-status")).toHaveText("Tentative");
  // QUALIFICATION-TABS (owner 2026-12-01: "remove documents from the qualification, also task history and cohort"): Units, Details, Fees
  await expect(page.getByTestId("student-panel")).toContainText(`CoE E${tag.slice(-7)}`);
  await expect(page.getByRole("tab", { name: /Documents|Tasks & history/ })).toHaveCount(0);

  // PLACES-ACTIVE-DEFERRED (owner 2026-12-18): only a student who has started holds a batch place, and a deferred student comes back on the day
  // a unit of theirs starts. The student is therefore started and placed here (fixture) before the deferral.
  sql(`begin; set local session_replication_role = replica; update public.intake_enrolments set status = 'active' where id = '${qid}'; set local session_replication_role = origin;
       with b as (insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, status, start_date)
         values ('${intake}', 'ZZB1', 'ZZ batch', '${ids.course}', 'regular', 'planned', date_trunc('week', current_date + 45)::date) returning id)
       insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date)
         select id, '${ids.unit}', 'regular', '${ids.course}', date_trunc('week', current_date + 45)::date, date_trunc('week', current_date + 45)::date + 27 from b;
       insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) select '${qid}', unit_id, id, 'e2e' from public.intake_batch_units where unit_id = '${ids.unit}'; commit;`);
  await page.goto(`/admin/students?student=${student}&enrolment=${qid}`);
  await expect(page.getByTestId("qualification-status")).toHaveText("In Progress", { timeout: 30_000 });

  // Defer (DEFERRAL-ADMIN-DIRECT, DEFERRAL-RETURN-AT-UNIT-START, owner 2026-12-04): under More actions; an Admin defers at once, back on
  // the day one of the student's units starts; the CoE student gets the PRISMS task.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Deferral (request / approve)" }).click();
  await expect(page.getByTestId("deferral-request-send")).toBeDisabled();
  await choose(page.locator("#deferral-reason"), { label: "Visa delay" });
  await choose(page.locator("#deferral-back"), { index: 1 });
  await page.getByTestId("deferral-request-send").click();
  await expect(page.getByTestId("qualification-status")).toHaveText("Deferred", { timeout: 30_000 });
  await expect.poll(() => sql(`select count(*) from public.qualification_tasks where enrolment_id = '${qid}' and kind = 'prisms_report'`)).toBe("1");
  expect(sql(`select status || '/' || status_reason from public.intake_enrolments where id = '${qid}'`)).toBe("deferred/Visa delay");

  // QUALIFICATION-FILTERS: "PRISMS to report" lists it; "Needs placement" lists an Enrolled application whose placement did not go through
  await page.goto("/admin/qualifications?task=prisms");
  await expect(page.getByTestId("students-row").filter({ hasText: `ZZQ${tag.slice(-4)}` })).toContainText("Deferred");
  sql(`insert into public.qualification_tasks(kind, application_id, student_id, title, detail) values ('place_manually', '${app}', '${student}', 'Place student manually', 'ZZ placement check ${tag}')`);
  await page.goto("/admin/qualifications?task=place");
  await expect(page.getByTestId("waiting-placement-item").filter({ hasText: `ZZ placement check ${tag}` })).toContainText("Zz Quentin");
  await expect(page.getByTestId("students-row").filter({ hasText: `ZZQ${tag.slice(-4)}` })).toHaveCount(0);
  // QUALIFICATION-BRIEF: an Admin edits commencement and expected completion; the change is in the history
  await page.goto(`/admin/qualifications/${qid}`);
  await expect(page).toHaveURL(new RegExp(`/admin/students/${student}\\?enrolment=${qid}$`));
  await page.getByRole("tab", { name: "Details" }).click();
  await page.getByTestId("qualification-edit-dates").click();
  await page.getByTestId("qualification-dates-start").fill(inDays(45));
  await page.getByTestId("qualification-dates-end").fill(inDays(320));
  // COURSE-END-DATE: a typed end date is a correction and needs a reason
  await expect(page.getByTestId("qualification-dates-save")).toBeDisabled();
  await page.locator("#q-dates-note").fill("Agreed with the student");
  await page.getByTestId("qualification-dates-save").click();
  await expect(page.getByText("Dates saved.", { exact: true })).toBeVisible();
  expect(sql(`select count(*) from public.intake_enrolment_status_history where enrolment_id = '${qid}' and coalesce(reason, '') || coalesce(note, '') ilike '%dates changed%'`)).not.toBe("0"); // the history stays on record
  expect(sql(`select course_start_date::text || '/' || course_end_date::text from public.intake_enrolments where id = '${qid}'`)).toBe(`${inDays(45)}/${inDays(320)}`);

  // The student's Qualification tab and the application's card.
  await page.goto(`/admin/students/${student}`);
  await page.getByRole("tab", { name: /^Qualifications/ }).first().click(); // STUDENT-FOLDERS: the four folders
  await expect(page.getByTestId("qualification-status")).toHaveText("Deferred");
  await page.goto(`/admin/applications/${app}`);
  await expect(page.getByTestId("qualification-card")).toContainText("Deferred");
});

// COURSE-END-DATE (owner 2026-12-24): the course end date is the start plus the weeks; the timetable only moves "Last class". Classes past the end
// show a line to staff; a changed start works the end out again; a typed end is a correction and needs a reason of 5 characters.
test("COURSE-END-DATE: a longer timetable shows the last class and never moves the end; start and correction from Edit dates", async ({ page }) => {
  const admin = await createAdmin("course-end");
  const t = `E${tag.slice(-5)}`, course = `course-ced-${tag}`;
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) select id, 'Zz Endy', 'zz.endy.${tag.toLowerCase()}@example.test' from public.agencies order by created_at desc limit 1 returning id`).split("\n")[0];
  const id = sql(`set session_replication_role = replica;
    insert into public.cms_courses(id, slug, code, name, status, mode, cricos_duration_weeks) values ('${course}', '${course}', 'CED${t}', 'ZZ Course End ${t}', 'Published', 'Face to Face', 66);
    with i as (insert into public.course_intakes(course_id, start_date, end_date, label, study_load) values ('${course}', '2027-01-04', '2029-12-30', 'ZZ CED', 'coe') returning id)
    insert into public.intake_enrolments(intake_id, student_id, course_id, enrolment_type, status, enrolled_on, course_start_date, course_end_date, course_end_start, course_end_weeks, course_end_basis, expected_end_date)
      select i.id, '${student}', '${course}', 'CoE', 'active', '2027-01-04', '2027-01-04', public.course_official_end('${course}', '2027-01-04', 'coe'), '2027-01-04', 66, 'rule', '2028-11-19' from i returning id;`)
    .split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
  const saved = () => sql(`select course_start_date || '|' || course_end_date || '|' || course_end_basis from public.intake_enrolments where id = '${id}'`);
  expect(saved()).toBe("2027-01-04|2028-04-10|rule");
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/students/${student}?enrolment=${id}`);
  await expect(page.getByTestId("enrolment-last-class")).toHaveText("Classes run until 19 Nov 2028, 32 weeks after the course end date", { timeout: 60_000 });
  await expect(page.getByText("Course end date", { exact: true }).first()).toBeVisible();
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/ced-qualification.png` });
  // a changed start: the end is worked out again
  await page.getByRole("tab", { name: "Details" }).click();
  await page.getByTestId("qualification-edit-dates").click();
  await expect(page.getByTestId("qualification-dates-rule")).toContainText("66 weeks");
  await page.getByTestId("qualification-dates-start").fill("2027-01-06");
  await page.getByTestId("qualification-dates-save").click();
  await expect.poll(saved).toBe("2027-01-06|2028-04-17|rule");
  // a correction of the end: 5 characters, spaces do not count
  await expect(page.getByTestId("qualification-dates-save")).toHaveCount(0);
  await page.getByTestId("qualification-edit-dates").click();
  await page.getByTestId("qualification-dates-end").fill("2028-05-01");
  const note = page.locator("#q-dates-note");
  for (const text of ["", "     ", "abcd"]) { await note.fill(text); await expect(page.getByTestId("qualification-dates-save")).toBeDisabled(); }
  await note.fill("Fixed");
  await page.getByTestId("qualification-dates-save").click();
  await expect.poll(saved).toBe("2027-01-06|2028-05-01|correction");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("enrolment-last-class")).toBeVisible();
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/ced-qualification-phone.png` });
});

// MENU-PHONE (owner 2026-11-27): "Take action" opens as a bottom sheet on phones (title, every option in full, Cancel) and as a
// dropdown kept inside the viewport on desktop.
test.describe("Take action menu", () => {
  test.use({ deviceScaleFactor: 2 });
test("Take action: bottom sheet at 390px, dropdown inside the viewport at 1280px", async ({ page }) => {
  const admin = await createAdmin("menu-admin");
  const agency = sql(`insert into public.agencies(name, code, status) values ('ZZ Menu ${tag}', 'ZZM-${tag}', 'Active') returning id`).split("\n")[0];
  // the agency onboarding gate: an agent agreement on file before applications (as wfAgency in regression.spec)
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'agreement.pdf', 'fixtures/e2e/${agency}/agreement.pdf')`);
  const app = sql(`insert into public.enrollment_applications(agency_id, status, student_name, student_email, data) values ('${agency}', 'draft', 'Zz Menu', 'zz.menu.${tag.toLowerCase()}@blackhole.postmarkapp.com', '{}'::jsonb) returning id`).split("\n")[0];
  // a submitted application (fixture: set directly, the signing flow is tested elsewhere)
  sql(`begin; set local session_replication_role = replica; update public.enrollment_applications set status = 'submitted', submitted_at = now() where id = '${app}'; commit;`);
  await signInAsAdmin(page, admin.email);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/admin/applications/${app}`);
  await page.getByTestId("take-action").first().click();
  const sheet = page.getByTestId("take-action-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Take action" })).toBeVisible();
  await expect(sheet.getByTestId("take-action-cancel")).toBeVisible();
  const menu = page.getByTestId("take-action-menu");
  const box = await menu.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390 + 0.5).toBe(true);
  // every option is in full width inside the sheet (scrolling to each one)
  const items = menu.getByRole("menuitem");
  const count = await items.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) {
    await items.nth(i).scrollIntoViewIfNeeded();
    const b = await items.nth(i).boundingBox();
    expect(b && b.x >= 0 && b.x + b.width <= 390 + 0.5).toBe(true);
  }
  await items.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/take-action-phone-390.png" });
  await sheet.getByTestId("take-action-cancel").click();
  await expect(sheet).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/admin/applications/${app}`);
  await page.getByTestId("take-action").first().click();
  await expect(page.getByTestId("take-action-sheet")).toHaveCount(0);
  const drop = page.getByTestId("take-action-menu");
  await expect(drop).toBeVisible();
  const d = await drop.boundingBox();
  expect(d && d.x >= 0 && d.y >= 0 && d.x + d.width <= 1280 && d.y + d.height <= 800).toBe(true);
  await page.screenshot({ path: "test-results/take-action-desktop-1280.png" });
});
});

// SIGNED-APPLICATION (owner 2026-11-27): after signing, the Review & signature tab shows the read-only Signed card (who and when, the drawn
// signature, the declarations in the wording agreed to, ticked) and the signed PDF; no IP or other signing certificate detail; the
// application is read-only for everyone (the database refuses changes).
test.describe("Signed application", () => {
  test.use({ deviceScaleFactor: 2 });
  test("student, agent and admin see the Signed card; nobody can change the answers", async ({ page }) => {
    test.setTimeout(180_000);
    const student = await createStudentLogin("signed-student");
    const agentWho = person("signed-agent");
    const agentAuth = await createAuthUser(agentWho.email);
    const agentProfile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${agentAuth}', 'Zz Signed Agent', '${agentWho.email}', '${agentWho.local}', 'Active') returning id`).split("\n")[0];
    sql(`insert into public.agency_memberships(user_id, agency_id, role) values ('${agentProfile}', '${student.agency}', 'agent')`);
    // A drawn signature (a stroke on a canvas, as the signature box makes it).
    await page.goto("about:blank");
    const png = await page.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 480; c.height = 140; const g = c.getContext("2d")!;
      g.lineWidth = 3; g.strokeStyle = "#1f2937"; g.beginPath(); g.moveTo(20, 100);
      for (let x = 20; x < 460; x += 6) g.lineTo(x, 70 + Math.sin(x / 18) * 30 + Math.cos(x / 7) * 8);
      g.stroke(); return c.toDataURL("image/png");
    });
    const app = sql(`insert into public.enrollment_applications(agency_id, student_id, student_name, student_email, status, data, reference, assigned_agent_id, created_by)
      values ('${student.agency}', '${student.student}', 'Zz Signer', '${student.email}', 'draft', '{"values": {"first_name": "Zz", "last_name": "Signer", "mobile": "0411111111"}}', 'ZZ-SIGN-${tag}', '${agentProfile}', '${agentProfile}') returning id`).split("\n")[0];
    const consents = sql(`insert into public.enrollment_application_consents(application_id, method, declaration_version, recorded_by_name, signer_role, declaration_key, text_version, text_hash, ip, user_agent)
      select '${app}', 'portal_signature', t.version, 'Zz Signer', 'student', t.key, t.version, t.hash, '203.0.113.77', 'ZZ-Agent/9.9' from public.application_declaration_texts t where t.active order by t.sort returning id`).split("\n").filter(Boolean);
    sql(`begin; set local session_replication_role = replica;
      update public.enrollment_applications set status = 'submitted', submitted_at = now(), version = 1 where id = '${app}';
      insert into public.application_signatures(application_id, signer_role, signer_name, png, ip, user_agent) values ('${app}', 'student', 'Zz Signer', '${png}', '203.0.113.77', 'ZZ-Agent/9.9');
      set local session_replication_role = origin;
      insert into public.enrollment_application_versions(application_id, version, snapshot)
        select '${app}', 1, a.data || jsonb_build_object('submission', jsonb_build_object('consentIds', '${JSON.stringify(consents)}'::jsonb, 'declarationVersion', '2026-11-25', 'actor', '${agentProfile}'))
        from public.enrollment_applications a where a.id = '${app}';
      commit;`);
    const firstDeclaration = sql(`select title from public.application_declaration_texts where active order by sort limit 1`);

    const check = async (who: string) => {
      // AGENT-TABS (owner 2026-12-19): an agent has no Review & signature tab; the signed record is on Documents
      const tab = page.getByRole("button", { name: who === "agent" ? /^Documents/ : /Review & signature/ }).first();
      await tab.click();
      const card = page.getByTestId("signed-application");
      await expect(card).toBeVisible();
      await expect(card.getByTestId("signed-by")).toContainText("Signed by Zz Signer on");
      await expect(card.getByTestId("signed-student").getByRole("img")).toBeVisible();
      await expect(card.getByTestId("signed-declarations")).toContainText(firstDeclaration);
      // the agent's Documents tab shows the short card: the declarations by name, their whole wording in the signed PDF
      if (who !== "agent") await expect(card.getByTestId("signed-declaration-text").first()).not.toBeEmpty();
      for (const box of await card.getByRole("checkbox").all()) { await expect(box).toBeChecked(); await expect(box).toBeDisabled(); }
      await expect(card).not.toContainText("203.0.113.77");
      await expect(card).not.toContainText("ZZ-Agent");
      const download = page.waitForEvent("download");
      await card.getByTestId("signed-download").click();
      expect((await download).suggestedFilename()).toBe(`signed-application-ZZ-SIGN-${tag}.pdf`);
      await page.setViewportSize({ width: 1280, height: 1400 });
      await tab.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.screenshot({ path: `test-results/signed-${who}.png` });
    };

    await signInThroughTheForm(page, student.email);
    await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
    await page.goto(`/agency/applications/${app}`);
    await check("student");
    await signOutEverywhere(page);

    await signInThroughTheForm(page, agentWho.email);
    await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
    await page.goto(`/agency/applications/${app}`);
    await check("agent");
    await signOutEverywhere(page);

    const admin = await createAdmin("signed-admin");
    await signInAsAdmin(page, admin.email);
    await page.goto(`/admin/applications/${app}`);
    await expect(page.getByRole("button", { name: /Document upload wizard/ })).toHaveCount(0);
    await check("admin");
    // APPLICATION-FORM-TEMPLATES: the signed copy says which form printed it (recorded when the version was saved).
    await expect(page.getByTestId("signed-form-template")).toContainText("Application for Enrolment (standard)");
    // HOUSE-STYLE: the staff PDF button prints the same designed form.
    const pdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const file = await pdf;
    expect(file.suggestedFilename()).toMatch(/^application-ZZ-SIGN-/);
    const bytes = await (await import("node:fs")).promises.readFile(await file.path());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(20_000); // the designed form (letterhead, sections, signature), not the plain layout
    // Nobody changes a signed application's answers (the database refuses it, whoever writes).
    expect(() => sql(`update public.enrollment_applications set data = jsonb_set(data, '{values,preferred_intake}', '"Jan 2030"') where id = '${app}'`)).toThrow(/signed, so it cannot be changed/);
  });
});

// APPLICATION-FORM-TEMPLATES (owner 2026-11-27): Documents & Signatures › Templates holds the Application form (the standard one is the
// default); the editor previews it with a sample application as a PDF; staff make another one the default.
test.describe("Application form templates", () => {
  test.use({ deviceScaleFactor: 2 });
  test("the standard form is the default; preview with a sample application; make another default", async ({ page }) => {
    test.setTimeout(180_000);
    // re-runnable: copies made by an earlier run of this test are removed (lab data only)
    sql(`delete from hr.sign_template_versions where template_id in (select id from hr.sign_templates where category = 'application_form' and name like '%(standard) (copy)%');
      delete from hr.sign_templates where category = 'application_form' and name like '%(standard) (copy)%';
      update hr.sign_templates set is_default = (name = 'Application for Enrolment (standard)') where category = 'application_form';`);
    const admin = await createAdmin("afm-admin");
    await signInAsAdmin(page, admin.email);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/admin/signing/templates");
    const row = page.getByTestId("sign-template-row").filter({ hasText: "Application for Enrolment (standard)" }).filter({ hasNotText: "(copy)" });
    await expect(row).toBeVisible();
    await expect(row.getByTestId("application-form-default")).toHaveText("Default");
    await page.screenshot({ path: "test-results/afm-templates.png" });
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByTestId("application-form-help")).toBeVisible();
    await page.screenshot({ path: "test-results/afm-editor.png" });
    await page.getByTestId("application-form-preview-sample").click();
    await expect(page.getByText("Template preview (PDF)")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: "test-results/afm-preview.png" });
    await page.keyboard.press("Escape");
    // A copy, made the default: newly signed applications print with it; the standard one is no longer the default.
    await page.goto("/admin/signing/templates");
    await row.getByRole("button", { name: "Duplicate" }).click();
    const copy = page.getByTestId("sign-template-row").filter({ hasText: "(standard) (copy)" });
    await copy.getByTestId("application-form-make-default").click();
    await expect(copy.getByTestId("application-form-default")).toHaveText("Default");
    expect(sql(`select count(*) from hr.sign_templates where category = 'application_form' and is_default and deleted_at is null`)).toBe("1");
    // back to the standard one for the other tests
    await row.getByTestId("application-form-make-default").click();
    await expect(row.getByTestId("application-form-default")).toBeVisible();
    // HOUSE-STYLE: a new document template starts with the house letterhead and footer presets.
    await page.getByTestId("new-template").click();
    await page.getByTestId("template-audience-agency").click();
    const dialog = page.getByTestId("template-dialog");
    await expect(dialog).toContainText("Total Pages", { timeout: 15_000 });
    await page.screenshot({ path: "test-results/house-document-template.png" });
  });
});

// DYNAMIC-DOCUMENTS (20261225150000): the enrolment form's fields follow a new document: read by the AI (mocked here; the lab has no AI key,
// so the real function answers "off"), confirmed by an Admin, asked of the agent, the student and SLIT, kept by what was started before.
test.describe("Fields of a document", () => {
  let FORM = ""; // each organisation has its own copy of the standard enrolment form
  test.beforeAll(() => { FORM = sql("select id from hr.sign_templates where category = 'application_form' and name = 'Application for Enrolment (standard)' and tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"); });
  const snap = async (page: import("@playwright/test").Page, name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${name}.png` }); };
  const clear = () => sql(`update hr.sign_templates set form = null, version = version + 1 where id = '${FORM}' and form is not null`);
  const version = () => sql(`select version_major || '.' || version_minor from hr.sign_templates where id = '${FORM}'`);
  test.afterAll(() => { clear(); });
  const blankPdf = async (lines: string[], picture = false) => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); const p = doc.addPage([595, 842]);
    if (picture) p.drawRectangle({ x: 40, y: 400, width: 300, height: 200 }); else lines.forEach((l, i) => p.drawText(l, { x: 40, y: 800 - i * 20, size: 11, font }));
    return Buffer.from(await doc.save());
  };
  const blankWord = async (lines: string[]) => {
    const JSZip = (await import("jszip")).default; const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
    return await zip.generateAsync({ type: "nodebuffer" });
  };
  type Asked = { action: string; text?: string; pages?: string[]; current: { name: string; label: string; type: string }[] };
  const fill = async (page: import("@playwright/test").Page, file: { name: string; bytes: Buffer; type: string }) => {
    await page.getByTestId("form-blank").check();
    await page.getByTestId("form-file").setInputFiles({ name: file.name, mimeType: file.type, buffer: file.bytes });
  };
  const LINES = Array.from({ length: 12 }, (_, i) => `ZZ made-up enrolment form, question line ${i + 1}: ______________`);

  test("an Admin confirms a new document: scan, Word, same file, added / removed / renamed, protected, two editors, AI off, restore", async ({ page, browser }) => {
    test.setTimeout(240_000);
    clear();
    const before = version();
    const admin = await createAdmin("dyn-admin");
    await signInAsAdmin(page, admin.email);
    await page.setViewportSize({ width: 1280, height: 900 });
    let mode: "off" | "same" | "changed" = "off"; const asked: Asked[] = [];
    await page.route("**/functions/v1/document-signing**", async (route) => {
      const raw = route.request().postData() ?? "";
      if (mode === "off" || !raw.startsWith("{") || JSON.parse(raw).action !== "document_read") return route.continue();
      const body = JSON.parse(raw) as Asked; asked.push(body);
      const same = body.current.map((c) => ({ label: c.label, type: c.type, matches: c.name, sure: true }));
      const fields = mode === "same" ? same : [...same.filter((f) => !["hear_about", "passport_number"].includes(f.matches)).map((f) => (f.matches === "mobile" ? { ...f, label: "Phone number" } : f)),
        { label: "Do you have your own laptop?", type: "yes_no", required: true, step: "study", by: "student" }, { label: "Which laptop is it?", type: "text", required: true, step: "study", by: "student", showIf: { label: "Do you have your own laptop?", equals: ["Yes"] } }];
      return route.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ fields, filled: false }) });
    });
    const open = async () => { await page.goto(`/admin/staff/templates?module=students&fields=${FORM}`); await expect(page.getByTestId("form-step-document")).toBeVisible({ timeout: 30_000 }); };
    await open();
    const pdf = { name: "zz-form.pdf", bytes: await blankPdf(LINES), type: "application/pdf" };
    // AI off: said plainly, and the fields can still be changed by hand
    await fill(page, pdf);
    await expect(page.getByTestId("form-error")).toContainText("by hand below", { timeout: 30_000 });
    // Word and a scan: the text, or pictures of the pages, are read
    mode = "same";
    await fill(page, { name: "zz-form.docx", bytes: await blankWord(LINES), type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    await expect(page.getByTestId("form-same")).toContainText(`No changes found. The version in use stays v${before}`, { timeout: 30_000 });
    expect(asked[0].text).toContain("question line 12");
    await fill(page, { name: "zz-scan.pdf", bytes: await blankPdf([], true), type: "application/pdf" });
    await expect.poll(() => asked.length, { timeout: 30_000 }).toBe(2);
    expect(asked[1].pages?.[0]).toMatch(/^data:image\/jpeg;base64,/);
    await expect(page.getByTestId("form-same")).toBeVisible();
    expect(version()).toBe(before);
    // changes: each one is decided; Next waits
    mode = "changed";
    await fill(page, pdf);
    await expect(page.getByTestId("form-step-changes")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("form-protected")).toContainText("1 question not in the new document stays");
    await expect(page.getByTestId("form-next")).toBeDisabled();
    const change = (text: string) => page.getByTestId("form-change").filter({ hasText: text });
    await expect(change("Phone number")).toHaveAttribute("data-kind", "renamed");
    await change("Phone number").getByTestId("change-accept").click();
    await change("Do you have your own laptop?").first().getByTestId("change-accept").click();
    await change("Which laptop is it?").getByTestId("change-accept").click();
    await page.locator('[data-testid="form-change"][data-kind="removed"]').getByTestId("change-accept").click();
    await snap(page, "dynamic-changes");
    await expect(page.getByTestId("form-next")).toBeEnabled();
    // two editors: a second Admin saves first (by hand, an agent question and a SLIT question); nothing is lost
    const other = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` }); const p2 = await other.newPage();
    const admin2 = await createAdmin("dyn-second"); await signInAsAdmin(p2, admin2.email);
    await p2.goto(`/admin/staff/templates?module=students&fields=${FORM}`);
    await p2.getByTestId("form-by-hand").click();
    for (const [label, by] of [["Agent file note", "agent"], ["Checked by SLIT", "staff"]]) {
      await p2.getByTestId("form-add").click();
      const editor = p2.locator('[data-testid^="field-editor-x_new_question"]');
      await editor.getByTestId("field-label").fill(label); await choose(editor.getByTestId("field-by"), { value: by }); await editor.getByTestId("field-required").check();
      await p2.getByTestId("question-edit").filter({ hasText: "Close" }).click();
    }
    await p2.getByTestId("form-next").click(); await expect(p2.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 60_000 });
    await p2.getByTestId("form-next").click(); await p2.getByTestId("form-publish").click();
    await expect(p2.getByText(/is now v/)).toBeVisible({ timeout: 30_000 }); await other.close();
    await page.getByTestId("form-next").click();
    await expect(page.getByTestId("form-preview")).toContainText("Do you have your own laptop?");
    await expect(page.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Phone", exact: true }).click(); await snap(page, "dynamic-preview");
    await page.getByTestId("form-next").click(); await page.getByTestId("form-publish").click();
    await expect(page.getByTestId("form-conflict")).toContainText("E2E Admin", { timeout: 30_000 });
    await snap(page, "dynamic-two-editors");
    await page.getByTestId("form-merge").click();
    await expect(page.getByTestId("form-all")).toContainText("Checked by SLIT");
    await page.getByTestId("form-next").click(); await expect(page.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("form-next").click(); await expect(page.getByTestId("form-step-publish")).toContainText("Removed: Source"); await snap(page, "dynamic-publish");
    await page.getByTestId("form-publish").click(); await expect(page.getByText(/is now v/)).toBeVisible({ timeout: 30_000 });
    const saved = JSON.parse(sql(`select form || jsonb_build_object('note', form_note) from hr.sign_templates where id = '${FORM}'`));
    expect(saved.added.map((f: { label: string }) => f.label).sort()).toEqual(["Agent file note", "Checked by SLIT", "Do you have your own laptop?", "Which laptop is it?"]);
    expect(saved.removed).toEqual(["hear_about"]); expect(saved.changed.mobile.label).toBe("Phone number"); expect(saved.note.file).toBe("zz-form.pdf"); expect(saved.note.path).toContain(FORM);
    // the same file again: no new version, without asking the AI
    const n = asked.length, now = version();
    await open(); await fill(page, pdf); await expect(page.getByTestId("form-same")).toBeVisible({ timeout: 30_000 }); expect(asked.length).toBe(n); expect(version()).toBe(now);
    // a protected question cannot be removed by hand and says why
    await page.getByTestId("form-by-hand").click();
    await expect(page.getByTestId("form-question-passport_number")).toContainText("the CoE, the USI and government reporting need it"); await expect(page.getByTestId("form-question-passport_number").getByTestId("question-remove")).toHaveCount(0);
  });

  test("the enrolment form keeps its design: not in Rebuild all, rebuilt alone only after a comparison, a new question leaves the wording as it is", async ({ page }) => {
    test.setTimeout(180_000);
    clear();
    const admin = await createAdmin("form-look"); await signInAsAdmin(page, admin.email); await page.setViewportSize({ width: 1280, height: 900 });
    const wording = () => sql(`select md5(concat_ws('|', header_html, body_html, footer_html)) from hr.sign_templates where id = '${FORM}'`);
    const name = sql(`select name from hr.sign_templates where id = '${FORM}'`), before = version(), words = wording();
    await page.goto("/admin/staff/templates?module=students");
    const row = page.locator(`[data-template-id="${FORM}"]`); await expect(row).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("template-rebuild-all").click();
    const dialog = page.getByRole("dialog"); await expect(dialog).toContainText("The enrolment form is not listed either"); await expect(dialog).not.toContainText(name);
    await snap(page, "look-rebuild-all"); await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0);
    const rebuild = async () => { if (!(await row.getByTestId("template-rebuild").isVisible())) await row.getByTestId("template-more").click(); await row.getByTestId("template-rebuild").click(); await expect(page.getByTestId("document-compare").locator("canvas").nth(1)).toBeVisible({ timeout: 60_000 }); };
    await rebuild();
    await expect(page.getByTestId("rebuild-confirm")).toBeDisabled(); await snap(page, "look-rebuild-one");
    await page.getByRole("button", { name: "Keep it as it is" }).click(); await expect(page.getByTestId("document-compare")).toHaveCount(0);
    await rebuild(); await page.getByTestId("rebuild-sure").check(); await expect(page.getByTestId("rebuild-confirm")).toBeEnabled();
    expect(version()).toBe(before); expect(wording()).toBe(words);
    // one more question, added under Fields: the design is not touched
    await page.goto(`/admin/staff/templates?module=students&fields=${FORM}`); await page.getByTestId("form-by-hand").click(); await page.getByTestId("form-add").click();
    const editor = page.locator('[data-testid^="field-editor-x_new_question"]'); await editor.getByTestId("field-label").fill("Do you have your own laptop?"); await choose(editor.getByTestId("field-by"), { value: "student" });
    await page.getByTestId("question-edit").filter({ hasText: "Close" }).click();
    await page.getByTestId("form-next").click(); await expect(page.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 60_000 }); await snap(page, "look-new-question");
    await page.getByTestId("form-next").click(); await page.getByTestId("form-publish").click(); await expect(page.getByText(/is now v/)).toBeVisible({ timeout: 30_000 });
    expect(wording()).toBe(words); expect(version()).not.toBe(before);
    expect(sql(`select form->'added'->0->>'label' from hr.sign_templates where id = '${FORM}'`)).toBe("Do you have your own laptop?");
  });

  test("rebuilding a letter: a Student Initial blank only on the Letter of Offer, and never a second footer line", async ({ page }) => {
    test.setTimeout(120_000);
    const admin = await createAdmin("letter-clean"); await signInAsAdmin(page, admin.email); await page.goto("/admin/staff/templates?module=students");
    await expect(page.locator(`[data-template-id="${FORM}"]`)).toBeVisible({ timeout: 30_000 });
    const rows = JSON.parse(sql("select json_agg(to_jsonb(t)) from hr.sign_templates t where kind = 'text' and status = 'active' and deleted_at is null and name not like 'E2E %'"));
    rows.push({ ...rows.find((r: { category: string }) => r.category === "attendance_letter"), name: "ZZ Letter of Offer", title: "Letter of Offer", category: "student_offer_letter" });
    const made = await page.evaluate(async (list) => {
      const src = "/src/pages/admin/components/signing/standardTemplate.ts"; const m = await import(/* @vite-ignore */ src);
      const lines = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; return [...d.children].filter((e) => e.textContent?.trim()).length; };
      const out = [];
      for (const t of list) { const once = await m.rebuildDocument(t); const twice = await m.rebuildDocument({ ...t, ...once });
        out.push({ name: t.name, category: t.category, footer: once.footer_html as string, blocks: lines(once.footer_html), same: twice.footer_html === once.footer_html }); }
      // a detail only the old footer printed goes into the same line
      out.push({ name: "extra", category: "extra", footer: (await m.rebuildDocument({ ...list.find((t: { category: string }) => t.category === "attendance_letter"), footer_html: "<p>Page {{page.number}} of {{page.total}} · {{institute.phone}} · {{letter.check_code}}</p>" })).footer_html as string, blocks: 1, same: true });
      return out;
    }, rows) as { name: string; category: string; footer: string; blocks: number; same: boolean }[];
    expect(made.length).toBeGreaterThan(10);
    for (const m of made) { expect(/Student Initial/.test(m.footer), m.name).toBe(m.category === "student_offer_letter"); expect(m.blocks, m.name).toBeLessThanOrEqual(1); expect(m.same, m.name).toBe(true); }
    const extra = made[made.length - 1].footer; expect(extra).toMatch(/Version [^|]*\|\s*\{\{letter\.check_code\}\}\s*\|\s*Page/); expect(extra).not.toContain("institute.phone");
    expect(made.map((m) => m.category)).toContain("student_offer_letter");
    // PRINTED-VERSION: a rebuilt letter prints the detail, never a typed number; the enrolment form gets no version it did not print
    for (const m of made) { expect(/Version\s+\d/.test(m.footer), m.name).toBe(false); if (/_letter$/.test(m.category) && m.category !== "offer_letter") expect(m.footer, m.name).toContain("Version {{document.version}}"); }
    expect(made.find((m) => m.category === "application_form")!.footer).not.toContain("document.version");
  });

  test("a version number typed in a footer is offered as the document's real version, and the preview prints it", async ({ page }) => {
    test.setTimeout(120_000);
    const admin = await createAdmin("printed-version"); await signInAsAdmin(page, admin.email);
    const id = sql("select id from hr.sign_templates where category = 'attendance_letter' and status = 'active' and deleted_at is null limit 1");
    const saved = sql(`select row_to_json(t)::text from hr.sign_templates t where id = '${id}'`);
    try {
      sql(`update hr.sign_templates set use_letterhead = false, footer_html = '<p>ATTENDANCE LETTER | Version 7.7 | Page {{page.number}} of {{page.total}}</p>', version = version + 1 where id = '${id}'`);
      const now = sql(`select version_major || '.' || version_minor from hr.sign_templates where id = '${id}'`), next = now.replace(/\d+$/, (n) => String(Number(n) + 1));
      await page.goto("/admin/staff/templates?module=students");
      const row = page.locator(`[data-template-id="${id}"]`); await expect(row).toBeVisible({ timeout: 30_000 });
      await row.locator("details > summary").last().click(); await row.getByTestId("template-edit").click();
      await expect(page.getByTestId("typed-version")).toContainText("Version 7.7");
      await page.getByTestId("typed-version-replace").click();
      await expect(page.getByTestId("typed-version")).toHaveCount(0);
      const printed = await page.evaluate(async ([row, number]) => {
        const v = "/supabase/functions/_shared/document-version.ts"; const m = await import(/* @vite-ignore */ v);
        return m.printedDocument({ footer_html: m.versionAsDetail(row) }, number).footer_html as string;
      }, ["<p>ATTENDANCE LETTER | Version 7.7 | Page {{page.number}} of {{page.total}}</p>", next]);
      expect(printed).toBe(`<p>ATTENDANCE LETTER | Version ${next} | Page {{page.number}} of {{page.total}}</p>`);
      await page.getByRole("button", { name: /^Save/ }).last().click();
      const confirm = page.getByTestId("letter-variable-check"); if (await confirm.isVisible({ timeout: 10_000 }).catch(() => false) || await confirm.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await page.getByRole("button", { name: /^Save/ }).last().click();
      await expect.poll(() => sql(`select version_major || '.' || version_minor || ' ' || (footer_html like '%Version {{document.version}}%') from hr.sign_templates where id = '${id}'`), { timeout: 20_000 }).toBe(`${next} true`);
    } finally {
      sql(`update hr.sign_templates t set footer_html = j->>'footer_html', body_html = j->>'body_html', header_html = j->>'header_html', use_letterhead = (j->>'use_letterhead')::boolean, version = t.version + 1 from (select $j$${saved}$j$::jsonb j) x where t.id = '${id}'`);
    }
  });

  test("the agent, the student and SLIT get the new questions; a started application keeps its own; moved by an Admin", async ({ page, browser }) => {
    test.setTimeout(240_000);
    const tag2 = `${Date.now()}`.slice(-6), first = `Dyna${tag2}`;
    const agency = sql(`insert into public.agencies(name, code, status) values ('E2E Dyn ${tag2}', 'DYN-${tag2}', 'Active') returning id`).split("\n")[0];
    sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'a.pdf', 'fixtures/${agency}/a.pdf')`);
    const student = sql(`insert into public.enrollment_students(agency_id, full_name, email) values ('${agency}', '${first} Student', 'dyn.${tag2}@example.test') returning id`).split("\n")[0];
    const login = async (role: "agent" | "student") => { const who = person(`dyn-${role}`); const id = await createAuthUser(who.email);
      const profile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${id}', 'E2E ${role}', '${who.email}', '${who.local}', 'Active') returning id`).split("\n")[0];
      sql(`insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('${profile}', '${agency}', '${role}', ${role === "student" ? `'${student}'` : "null"})`); return { ...who, id, profile }; };
    const agent = await login("agent"), learner = await login("student");
    const app = (extra = "") => sql(`insert into public.enrollment_applications(agency_id, status, student_name, student_email, student_id, created_by, assigned_agent_id, data) values ('${agency}', 'draft', '${first} Student', 'dyn.${tag2}@example.test', '${student}', '${agent.profile}', '${agent.profile}', '{"values":{"first_name":"${first}","courses_of_interest":[]}${extra}}') returning id`).split("\n")[0];
    sql(`update hr.sign_templates set form = null, version = version + 1 where id = '${FORM}'`);
    const old = app();
    sql(`update hr.sign_templates set version = version + 1, form = '{"removed":["hear_about"],"changed":{},"added":[{"key":"x_laptop","label":"Do you have your own laptop?","type":"yes_no","required":true,"step":"study","by":"student"},{"key":"x_model","label":"Which laptop is it?","type":"text","required":true,"step":"study","by":"student","showIf":{"field":"x_laptop","equals":["Yes"]}},{"key":"x_photo","label":"Photo of it","type":"file","required":false,"step":"study","by":"student"},{"key":"x_note","label":"Agent file note","type":"long_text","required":true,"step":"study","by":"agent"},{"key":"x_check","label":"Checked by SLIT","type":"yes_no","required":true,"step":"study","by":"staff"}]}' where id = '${FORM}'`);
    const fresh = app(',"wizard":{"docMode":"steps","activeStep":"study","furthestStep":"declare","completedSteps":["passport","visa","english","academic","licence","health","personal","address","language","identifier","usi","emergency","course"]}');
    sql(`set session_replication_role = replica; insert into public.enrollment_application_documents(application_id, category, storage_path, filename, student_id) select '${fresh}', c, '${fresh}/' || lower(replace(c, ' ', '-')) || '.pdf', c || '.pdf', '${student}' from unnest(array['Passport', 'Visa', 'English Test', 'Academic']) c`);
    // the agent, in the wizard
    await signInThroughTheForm(page, agent.email); await expect(page).toHaveURL(/\/agency/, { timeout: 30_000 });
    await page.goto(`/agency/applications/${fresh}?wizard=1`);
    const wizard = page.getByRole("dialog", { name: /Enrollment form/ });
    await expect(wizard.getByTestId("added-x_note")).toBeVisible({ timeout: 45_000 });
    await expect(wizard.getByTestId("added-x_check")).toHaveCount(0); await expect(wizard.locator("#wizard-hear_about")).toHaveCount(0);
    await wizard.getByRole("button", { name: /^Next/ }).click();
    await expect(wizard.getByTestId("added-x_note").getByRole("alert")).toHaveText("Answer this question.");
    await expect(wizard.getByTestId("added-x_laptop").getByRole("alert")).toHaveCount(0);
    await wizard.locator("#wizard-x_note").fill("Zz note from the agent"); await snap(page, "dynamic-agent-wizard");
    await wizard.getByRole("button", { name: /^Next/ }).click();
    await expect.poll(() => sql(`select coalesce(data->'values'->>'x_note', '') from public.enrollment_applications where id = '${fresh}'`), { timeout: 20_000 }).toBe("Zz note from the agent");
    // the student, on the page of cards, on a phone
    sql(`insert into skyline_private.application_handoffs(application_id, state, sent_at, sent_by) values ('${fresh}', 'with_student', now(), '${agent.id}')`);
    const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}`, viewport: { width: 390, height: 844 } }); const p = await context.newPage();
    await signInThroughTheForm(p, learner.email); await expect(p).toHaveURL(/\/agency/, { timeout: 30_000 });
    await p.goto(`/agency/applications/${fresh}`);
    await p.getByRole("button", { name: "I have read this notice" }).click({ timeout: 15_000 }).catch(() => undefined);
    await expect(p.getByTestId("application-cards")).toBeVisible({ timeout: 30_000 });
    await p.getByTestId("card-edit").filter({ visible: true }).last().scrollIntoViewIfNeeded();
    await snap(p, "dynamic-student-cards");
    const card = p.locator('[data-testid^="application-card"]').filter({ hasText: "Do you have your own laptop?" }).last();
    await card.getByTestId("card-edit").click();
    await expect(p.getByTestId("added-x_laptop")).toBeVisible({ timeout: 15_000 });
    await p.getByTestId("added-x_laptop").getByLabel("Yes").check();
    await p.locator("#workspace-x_model").fill("Made-up model 9"); await snap(p, "dynamic-student-edit");
    await expect(p.getByTestId("added-x_note")).toContainText("Your consultant answered this"); await expect(p.getByTestId("added-x_check")).toHaveCount(0);
    await expect.poll(() => sql(`select concat_ws('|', data->'values'->>'x_laptop', data->'values'->>'x_model') from public.enrollment_applications where id = '${fresh}'`), { timeout: 20_000 }).toBe("Yes|Made-up model 9");
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await p.getByRole("button", { name: "Review & signature" }).first().click(); await p.getByRole("button", { name: "Request a change" }).filter({ visible: true }).first().click({ timeout: 30_000 }); await choose(p.locator("#request-change-question"), { label: "Which laptop is it?" }); await p.keyboard.press("Escape"); await context.close();
    // SLIT: its own question, and the older application moved to the version in use
    const admin = await createAdmin("dyn-slit"); await signOutEverywhere(page); await signInAsAdmin(page, admin.email);
    await page.goto(`/admin/applications/${fresh}`);
    const panel = page.getByTestId("application-form-panel"); await expect(panel).toContainText("Checked by SLIT", { timeout: 30_000 });
    await expect(async () => { await panel.getByLabel("Yes").check({ timeout: 3_000 }); }).toPass({ timeout: 15_000 }); await panel.getByTestId("staff-answers-save").click(); await expect(panel).toContainText("Saved", { timeout: 15_000 }); await snap(page, "dynamic-slit-panel");
    expect(sql(`select data->'staffAnswers'->>'x_check' from public.enrollment_applications where id = '${fresh}'`)).toBe("Yes");
    await page.goto(`/admin/applications/${old}`); await page.getByRole("button", { name: /Save and close/ }).first().click({ timeout: 30_000 });
    await expect(page.getByTestId("form-move")).toBeVisible({ timeout: 30_000 }); await expect(page.getByTestId("added-x_laptop")).toHaveCount(0);
    await page.getByTestId("form-move").click(); await expect(page.getByRole("dialog")).toContainText("Adds Do you have your own laptop?"); await snap(page, "dynamic-move");
    await page.getByTestId("form-move-confirm").click();
    await expect.poll(() => sql(`select jsonb_array_length(data->'form'->'fields'->'added') from public.enrollment_applications where id = '${old}'`), { timeout: 15_000 }).toBe("5");
  });

  // Release 3: the agent application form, the agreement and the referee form on the same engine.
  test("agents: added questions before sending, for the agency (390 px) and a referee; removed ones go; an unsigned one moves", async ({ page, browser }) => {
    test.setTimeout(300_000);
    const { createHash, randomBytes } = await import("node:crypto"), { readFileSync } = await import("node:fs"), { PDFDocument } = await import("pdf-lib");
    const n = `${Date.now()}`.slice(-6), admin = await createAdmin("dyn-agents"), mail = `zz.dyn.${n}@blackhole.postmarkapp.com`;
    const session = await (await import("./support")).signedInClient(admin.email); const jwt = (await session.auth.getSession()).data.session!.access_token;
    const { E2E_API_URL, E2E_ANON_KEY } = await import("./env");
    const call = async (body: Record<string, unknown>, file?: Buffer) => {
      const init: RequestInit = file ? (() => { const f = new FormData(); f.set("data", JSON.stringify(body)); f.set("file", new File([new Uint8Array(file)], "blank.pdf", { type: "application/pdf" })); return { body: f }; })() : { body: JSON.stringify(body), headers: { "content-type": "application/json" } };
      const r = await fetch(`${E2E_API_URL}/functions/v1/document-signing`, { method: "POST", ...init, headers: { ...(init.headers as Record<string, string> ?? {}), authorization: `Bearer ${jwt}`, apikey: E2E_ANON_KEY } });
      const out = await r.json() as Record<string, never>; expect(r.status, JSON.stringify(out).slice(0, 400)).toBeLessThan(300); return out as Record<string, string> & Record<string, never>;
    };
    if (sql("select count(*) from hr.sign_templates where system_key like 'agent_%form' or system_key = 'agent_agreement'") !== "3")
      for (const [which, name] of [["form", "agent_application_form"], ["agreement", "agent_agreement"], ["referee", "agent_referee_check_form"]] as const) await call({ action: "agent_onboarding_install", which }, readFileSync(`public/templates/${name}_${words("SLIT") === "SLIT" ? "template_blank" : "neutral"}.pdf`));
    const KEYS = "('agent_application_form', 'agent_agreement', 'agent_referee_check_form')";
    const reset = () => sql(`update hr.sign_templates set form = null, version = version + 1 where system_key in ${KEYS} and form is not null; select count(hr.sign_template_version(t.id, t.created_by)::text) from hr.sign_templates t where t.system_key in ${KEYS} and not exists (select 1 from hr.sign_template_versions v where v.template_id = t.id and v.version = t.version)`); reset();
    const agency = sql(`insert into public.agencies(name, code, business_email, country, status) values ('ZZ Dyn Agents ${n}', 'ZDA-${n}', '${mail}', 'Australia', 'Inactive') returning id`).split("\n")[0];
    const contact = sql(`insert into public.agents(business_id, full_name, email, phone, role, status) values ('${agency}', 'Zz Contact', '${mail}', '+61390001234', 'agency_admin', 'Inactive') returning id`).split("\n")[0];
    const data = (answers: Record<string, string>) => ({ answers, message: "", commencementDate: inDays(7), endDate: "", territory: "Victoria", commissionPercent: "20", commissionGst: "exclusive", commissionOn: "tuition", adminName: "Zz Signatory", adminPosition: "CEO", witnessName: "", witnessPng: null, adminSignature: { kind: "typed", name: "Zz Signatory" } });
    await call({ action: "agent_onboarding_presend_save", agencyId: agency, data: { agentId: contact, ...data({}) } });
    await call({ action: "agent_onboarding_presend_send", agencyId: agency, data: data({}) });
    const row = () => sql(`select id || '|' || application_request_id from public.agency_onboarding where agency_id = '${agency}'`).split("|");
    const [onboarding, first] = row();
    expect(sql(`select coalesce(form::text, 'none') from hr.sign_requests where id = '${first}'`), "no fields changed: nothing about them on the request").toBe("none");
    const link = (request: string) => { const token = randomBytes(32).toString("hex"); sql(`insert into hr.sign_tokens(token_hash, recipient_id) select '${createHash("sha256").update(token).digest("hex")}', id from hr.sign_recipients where request_id = '${request}' limit 1`);
      sql(`update hr.sign_recipients set state = 'sent' where request_id = '${request}' and state = 'pending'; update hr.sign_requests set state = 'sent', expires_at = now() + interval '9 days' where id = '${request}' and state in ('draft', 'sending', 'email_failed')`); return token; };
    const declared = Object.fromEntries(["dha_policies", "education_policies", "national_code", "conflicts_of_interest", "code_of_ethics"].map((k) => [k, true]));
    const ref = (i: number) => ({ [`ref${i}_contact_name`]: `Zz Referee ${i}`, [`ref${i}_organisation`]: `Zz Org ${i}`, [`ref${i}_position`]: "Manager", [`ref${i}_email`]: `zz.ref${i}.${n}@blackhole.postmarkapp.com`, [`ref${i}_phone`]: `+6139000123${i}`, [`ref${i}_address`]: "1 Zz St" });
    const typed = { agent_legal_entity: `ZZ Dyn Agents ${n}`, agent_trading_name: `ZZ Dyn Agents ${n}`, agent_agency_name: `ZZ Dyn Agents ${n}`, agent_abn: "51824753556", agent_year_founded: "2015", contact_title: "Mr", contact_given_name: "Zz", contact_family_name: "Contact", contact_position: "Director", contact_email: mail, contact_phone: "+61390001234",
       services_provided: "Course counselling", popular_courses: "Automotive", promotion_plan: "Open days", agent_years_as_education_agent: "5", students_recruited_per_year: "10", number_of_offices: "1", staff_count: "7", slit_recruitment_target: "5",
      org_chart_attached: "NO", business_profile_attached: "NO", litigation_involved: "NO", eatc_completed: "NO", works_with_sub_agents: "NO", gst_registered: "YES", declarant_name: "Zz Contact", declarant_role: "Director", ...ref(1), ...ref(2) };
    sql(`insert into public.agency_onboarding_drafts(request_id, recipient_id, draft) select '${first}', id, '${JSON.stringify({ answers: typed, acn: "", marn: "", declarations: declared, step: 0, stepId: "business" })}' from hr.sign_recipients where request_id = '${first}' on conflict (request_id) do update set draft = excluded.draft`);
    const oldToken = link(first);

    // an Admin changes the fields of the three documents: the same screen as the enrolment form, by hand
    await signInAsAdmin(page, admin.email); await page.setViewportSize({ width: 1280, height: 900 });
    await page.route("http://kong:8000/**", (r) => r.continue({ url: r.request().url().replace("http://kong:8000", E2E_API_URL) }));
    const template = (key: string) => sql(`select id from hr.sign_templates where system_key = '${key}'`);
    const edit = async (key: string, questions: Array<{ label: string; type?: string; by?: string }>, remove?: string) => {
      await page.goto(`/admin/staff/templates?module=agents&fields=${template(key)}`);
      await page.getByTestId("form-by-hand").click({ timeout: 30_000 });
      if (remove) await page.getByTestId(`form-question-${remove}`).getByTestId("question-remove").click();
      for (const q of questions) {
        await page.getByTestId("form-add").click(); const editor = page.locator('[data-testid^="field-editor-x_new_question"]');
        await editor.getByTestId("field-label").fill(q.label); if (q.type) await choose(editor.getByTestId("field-type"), { value: q.type }); if (q.by) await choose(editor.getByTestId("field-by"), { value: q.by }); await editor.getByTestId("field-required").check();
        await page.getByTestId("question-edit").filter({ hasText: "Close" }).click();
      }
      await page.getByTestId("form-next").click(); await expect(page.getByTestId("form-step-preview").locator("canvas").first()).toBeVisible({ timeout: 90_000 }); await snap(page, `dynamic-${key}-preview`);
      await page.getByTestId("form-next").click(); await page.getByTestId("form-publish").click(); await expect(page.getByText(/is now v/)).toBeVisible({ timeout: 30_000 });
    };
    await edit("agent_application_form", [{ label: "Do you have insurance?", type: "yes_no" }, { label: "Marketing plan", type: "long_text" }, { label: "SLIT region", by: "staff" }], "agent_fax");
    await edit("agent_agreement", [{ label: "Bank account country" }]);
    await edit("agent_referee_check_form", [{ label: "Would you work with them again?", type: "yes_no" }]);
    expect(sql(`select jsonb_array_length(form->'printed'->'spots') from hr.sign_templates where system_key = 'agent_application_form'`), "the removed question's words are found in the document").toBe("1");

    // the one already sent keeps its questions until an Admin moves it
    const phone = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}`, viewport: { width: 390, height: 844 } }); const p = await phone.newPage();
    await phone.route("http://kong:8000/**", (r) => r.continue({ url: r.request().url().replace("http://kong:8000", E2E_API_URL) }));
    await p.goto(`/sign#t=${oldToken}`); await expect(p.getByTestId("f04-next")).toBeVisible({ timeout: 60_000 }); await expect(p.getByTestId("added-fields")).toHaveCount(0);
    await page.goto(`/admin/agencies/${agency}?tab=onboarding`);
    await expect(page.getByTestId("onboarding-move")).toBeVisible({ timeout: 45_000 }); await page.getByTestId("onboarding-move").click();
    await expect(page.getByTestId("onboarding-move-confirm")).toBeDisabled(); await page.locator('[data-testid="onboarding-move-dialog"] input').first().fill("Zz South"); await snap(page, "dynamic-agent-move");
    await page.getByTestId("onboarding-move-confirm").click();
    await expect.poll(() => row()[1], { timeout: 60_000 }).not.toBe(first);
    const second = row()[1]; expect(sql(`select state from hr.sign_requests where id = '${first}'`)).toBe("void");

    // the agency, on a phone: only the missing answers, then the signature
    const token = link(second);
    await p.goto("about:blank"); await p.goto(`/sign#t=${token}`); await expect(p.getByTestId("f04-next")).toBeVisible({ timeout: 60_000 });
    for (let i = 0; i < 6 && !(await p.getByTestId("f04-submit").count()); i++) {
      const office = p.locator("#f04-office-search");
      if (await office.count() && !(await p.getByTestId("f04-office-summary").count())) { // ADDRESS-UNIT-EVERYWHERE: through the signing link, by the real function against the lab's pretend service
        await office.fill("12 Smith St Carlton"); await p.locator("#f04-office-search-results").getByRole("option").nth(1).click();
        await expect(p.getByTestId("f04-office-summary")).toContainText("Unit 3, 12 Smith St"); await snap(p, "agent-office-unit");
      }
      const box = p.getByTestId("added-fields");
      if (await box.count()) {
        await expect(p.getByTestId("f04-next")).toBeDisabled(); await expect(box).not.toContainText("SLIT region");
        for (const yes of await box.getByLabel("Yes").all()) await yes.check(); for (const t of await box.getByRole("textbox").all()) await t.fill("Made-up answer. ".repeat((await t.evaluate((e) => e.tagName)) === "TEXTAREA" ? 20 : 9).trim());
        await box.scrollIntoViewIfNeeded(); await snap(p, `dynamic-agent-phone-${i}`);
      }
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await p.getByTestId("f04-next").click();
    }
    await expect(p.getByTestId("f04-review")).toContainText("Marketing plan"); await expect(p.getByTestId("f04-review")).toContainText("Bank account country"); await snap(p, "dynamic-agent-review");
    await p.getByTestId("f04-witness-name").fill("Zz Witness");
    const canvas = p.getByTestId("f04-witness").locator("canvas"); await canvas.scrollIntoViewIfNeeded(); const at = (await canvas.boundingBox())!;
    await p.mouse.move(at.x + 20, at.y + 30); await p.mouse.down(); await p.mouse.move(at.x + 120, at.y + 70, { steps: 8 }); await p.mouse.move(at.x + 180, at.y + 25, { steps: 8 }); await p.mouse.up();
    for (const pw of await p.locator('input[autocomplete="new-password"]').all()) await pw.fill("Zz-Made-up-2026");
    await p.getByTestId("f04-consent").check(); await expect(p.getByTestId("f04-next-hint")).toHaveCount(0); await p.getByTestId("f04-submit").click();
    await expect.poll(() => sql(`select state from hr.sign_requests where id = '${second}'`), { timeout: 90_000 }).toBe("signed");
    expect(sql(`select string_agg(key || '=' || left(coalesce(value, ''), 14), ',' order by key) from hr.sign_fields where request_id = '${second}' and key like 'x\\_%'`)).toContain("Made-up answer");
    const signed = sql(`select signed_path from hr.sign_requests where id = '${second}'`), before = sql(`select original_path from hr.sign_requests where id = '${first}'`);
    const file = async (path: string) => { const { data } = await (await import("./support")).serviceClient().storage.from("signing-documents").download(path); return new Uint8Array(await data!.arrayBuffer()); };
    const bytes = await file(signed); if (process.env.E2E_SHOTS_DIR) (await import("node:fs")).writeFileSync(`${process.env.E2E_SHOTS_DIR}/agent-signed.pdf`, bytes);
    expect((await PDFDocument.load(bytes)).getPageCount(), "one page of answers in the form and one in the agreement").toBe((await PDFDocument.load(await file(before))).getPageCount() + 2);

    // a referee answers the new question on the ordinary signing page
    await expect.poll(() => sql(`select count(*) from public.agency_onboarding_referees where onboarding_id = '${onboarding}'`), { timeout: 60_000 }).toBe("2");
    // the system sends the referee checks by itself after the signature; a lab without background calls is asked
    const asked = () => sql(`select coalesce(string_agg(request_id::text, ','), '') from public.agency_onboarding_referees where onboarding_id = '${onboarding}' and position = 1`);
    for (let i = 0; i < 20 && !asked(); i++) await page.waitForTimeout(1_000);
    if (!asked()) await call({ action: "agent_onboarding_send_referees", onboardingId: onboarding });
    const refRequest = sql(`select request_id from public.agency_onboarding_referees where onboarding_id = '${onboarding}' and position = 1`);
    await p.goto("about:blank"); await p.goto(`/sign#t=${link(refRequest)}`);
    await expect(p.getByTestId("signer-added")).toContainText("Would you work with them again?", { timeout: 60_000 }); await expect(p.getByTestId("added-missing")).toBeVisible();
    await p.getByTestId("signer-added").getByLabel("Yes").check(); await expect(p.getByTestId("added-missing")).toHaveCount(0); await snap(p, "dynamic-referee-phone");
    // MULTI-TENANT: the referee answers the rest of the form and signs it
    for (const box of await p.locator("input[type=text][data-field]:visible").all()) if (!(await box.inputValue())) await box.fill("Made-up");
    for (const box of await p.locator("label[data-field]:visible input[type=checkbox]").all()) if (!(await box.isChecked())) await box.check({ force: true });
    const named = p.getByLabel("Your full name"); if (!(await named.inputValue())) await named.fill("Zz Referee 1"); await p.getByTestId("consent").check();
    await p.getByRole("button", { name: "Sign document" }).last().click({ timeout: 30_000 });
    await expect.poll(() => sql(`select status from public.agency_onboarding_referees where onboarding_id = '${onboarding}' and position = 1`), { timeout: 90_000 }).toBe("received"); await snap(p, "referee-signed");

    // MULTI-TENANT: staff read the application and approve it: the agency is active with its countersigned agreement, both contacts can be invited
    await page.goto(`/admin/agencies/${agency}?tab=onboarding`); await page.getByTestId("review-application").click({ timeout: 45_000 });
    const approve = page.getByTestId("f04-review-approve");
    await approve.click({ timeout: 30_000 }); await expect(page.getByTestId("approve-referees-warning")).toBeVisible({ timeout: 30_000 }); await snap(page, "agency-approve"); 
    sql(`update public.agencies set status = 'Onboarding' where id = '${agency}'`); // as an agency added on the Agencies page is
    await page.getByTestId("approve-agency-confirm").click({ timeout: 30_000 });
    await expect.poll(() => sql(`select status from public.agencies where id = '${agency}'`), { timeout: 90_000 }).toBe("Active");
    await expect(page.getByText(/is active/).first()).toBeVisible({ timeout: 90_000 }); await snap(page, "agency-approved");
    await page.goto(`/admin/agencies/${agency}?tab=onboarding`); await expect(page.getByTestId("onboarding-status-line")).toContainText("Agreement signed", { timeout: 45_000 });
    if (words("SLIT") !== "SLIT") await expect(page.locator("main")).not.toContainText(/\bSLIT\b/);
    reset();
  });
});

// LETTERHEAD-DESIGNER (owner 2026-11-28): five checked designs from the brand, previews on three samples, applied where the admin chooses.
test.describe("Letterhead designer", () => {
  test.use({ deviceScaleFactor: 2 });
  test("five designs (Classic, Modern, Minimal, Bold, Formal), each passing the checks; Select all; applied as new versions", async ({ page }) => {
    test.setTimeout(240_000);
    // what the designs print is filled in where the organisation left it empty
    const mine = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid";
    sql(`insert into public.cms_settings (id, name, short_name) select 1, 'Skyline Institute of Technology', 'SLIT' where not exists (select 1 from public.cms_settings where ${mine})`);
    sql(`update public.cms_settings set name = coalesce(nullif(name, ''), 'Skyline Institute of Technology'), rto = coalesce(nullif(rto, ''), '45989'), cricos = coalesce(nullif(cricos, ''), '04114B'), address = coalesce(nullif(address, ''), 'Level 8, 310 King Street, Melbourne VIC 3000'),
      legal_name = coalesce(nullif(legal_name, ''), 'ZZ Legal Name Pty Ltd'), website = coalesce(nullif(website, ''), 'https://example.test/'), abn = coalesce(nullif(abn, ''), '20 643 760 721') where ${mine}`);
    // letters the offer tests left behind keep the initials line in their footer, which no letterhead may take out (a clear refusal)
    sql("update hr.sign_templates set status = 'archived' where name like 'E2E LOO issue %' and status = 'active'");
    const admin = await createAdmin("letterhead-admin");
    await signInAsAdmin(page, admin.email);
    await page.setViewportSize({ width: 1400, height: 1000 });
    await page.goto("/admin/signing/templates");
    await page.getByTestId("letterhead-designer-open").click();
    const designs = page.getByTestId("letterhead-design");
    await expect(designs).toHaveCount(5, { timeout: 60_000 });
    for (const style of ["Classic", "Modern", "Minimal", "Bold", "Formal"]) await expect(page.getByTestId("letterhead-designs")).toContainText(style);
    await expect(page.getByTestId("letterhead-checks")).toHaveCount(5);
    await expect(designs.first().locator("canvas").first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: "test-results/letterhead-designer.png" });
    await designs.nth(4).getByTestId("letterhead-use").click();
    await page.getByTestId("letterhead-select-all").click();
    for (const t of ["application_form", "letter_of_offer", "document_templates", "workbooks"]) await expect(page.getByTestId(`letterhead-target-${t}`)).toBeChecked();
    await page.screenshot({ path: "test-results/letterhead-apply.png" });
    await page.getByTestId("letterhead-apply").click();
    await expect(page.getByText(/is now used for: Application form, Letter of Offer, Document templates, Workbook added pages/)).toBeVisible({ timeout: 30_000 });
    expect(sql(`select style || '|' || array_to_string(targets, ',') from public.brand_letterheads where active`)).toBe("formal|application_form,letter_of_offer,document_templates,workbooks");
    expect(sql(`select (header_later_html is not null and header_html like '%institute.logo%')::text from hr.sign_templates where category = 'application_form' and is_default`)).toBe("true");
    expect(sql(`select use_letterhead::text from hr.sign_templates where category = 'application_form' and is_default`)).toBe("true");
    // LETTERHEAD-ON-DOCUMENTS: a new document template is on the letterhead by default (header and footer shown from it, not edited);
    // a PDF template and a one-time upload offer the same tick.
    await page.goto("/admin/signing/templates");
    await page.getByTestId("new-template").click();
    await page.getByTestId("template-audience-agency").click();
    const dialog = page.getByTestId("template-dialog");
    await expect(dialog.getByTestId("template-use-letterhead")).toBeChecked();
    await expect(dialog.getByTestId("section-letterhead-header")).toContainText(sql(`select name from public.cms_settings where ${mine}`).trim(), { timeout: 30_000 });
    await expect(dialog.getByTestId("section-letterhead-footer")).toContainText(`CRICOS ${sql(`select cricos from public.cms_settings where ${mine}`).trim()}`);
    await expect(dialog.getByTestId("section-editor-header")).toHaveCount(0);
    await page.screenshot({ path: "test-results/letterhead-template.png" });
    await dialog.getByTestId("template-use-letterhead").uncheck();
    await expect(dialog.getByTestId("section-editor-header")).toBeVisible();
  });
});
