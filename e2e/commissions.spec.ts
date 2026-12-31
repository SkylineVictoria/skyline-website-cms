import { expect, test, type Page } from "@playwright/test";
import { createAuthUser, person, playAddressSearch, resetRateLimits, shot, signInThroughTheForm, signOutEverywhere, sql } from "./support";

// ACM (client 2026-12-10, SLIT-ACM-001..009): the screens of Agent Commission Management. The rules and the worked numbers are proved by
// supabase/tests/acm.sql; these tests prove the screens: SLIT's Commissions page, the agency administrator's batch approval (lock), the
// financial-only agency accountant, the consultant's hub without batches, and the paused New application of an agency whose agreement ended.
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one

const tag = Math.random().toString(36).slice(2, 8);
const rows = (out: string) => out.split("\n").map((l) => l.trim()).filter((l) => l && !/^(BEGIN|COMMIT|SET)$/.test(l));
/** One RPC call (or several) signed in as a user, committed. Returns the last result line. */
function as(uid: string, body: string): string {
  const out = sql(`begin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', '${uid}', true),
       set_config('request.jwt.claims', json_build_object('sub', '${uid}', 'role', 'authenticated', 'aal', 'aal1')::text, true);
${body};
commit;`);
  return rows(out).pop() ?? "";
}
const one = (out: string) => rows(out)[0];

interface Seed { ceo: string; acct: string; rto: string; rtoEmail: string; cb: string; ceoEmail: string; acctEmail: string; agency: string; adminEmail: string; accountantEmail: string; consultantEmail: string;
  endedAdminEmail: string; enrolment: string; payment: string; ended: string }
let seed: Seed;

async function staff(label: string, role: "Admin" | "Editor", extra: { permission?: string; rto?: boolean } = {}) {
  const { email } = person(label);
  const id = await createAuthUser(email);
  sql(`insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values (gen_random_uuid()::text, 'E2E ${label}', '${email}', '${role}', 'Active', '${id}', false, ${extra.rto ? "true" : "false"})`);
  if (extra.permission) sql(`insert into public.cms_permissions(user_id, permission) values ('${id}', '${extra.permission}')`);
  return { id, email };
}
async function agencyUser(agency: string, label: string, role: string) {
  const { email, local } = person(label);
  const id = await createAuthUser(email);
  const profile = one(sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${id}', 'E2E ${label}', '${email}', '${local}', 'Active') returning id`));
  sql(`insert into public.agency_memberships(user_id, agency_id, role, status) values ('${profile}', '${agency}', '${role}', 'Active')`);
  return { id, email, profile };
}
function newAgency(name: string): string {
  const id = one(sql(`insert into public.agencies(name, code, status) values ('${name}', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id`));
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${id}', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/${id}/agreement.pdf')`);
  return id;
}

test.beforeAll(async () => {
  resetRateLimits();
  const ceo = await staff(`acm-ceo-${tag}`, "Admin", { permission: "finance.ceo" });
  const acct = await staff(`acm-acct-${tag}`, "Admin", { permission: "finance.accountant" });
  const rto = await staff(`acm-rto-${tag}`, "Editor", { rto: true });
  const agency = newAgency(`ZZ E2E ACM Agency ${tag}`);
  const admin = await agencyUser(agency, `acm-agency-admin-${tag}`, "agency_admin");
  const accountant = await agencyUser(agency, `acm-agency-acct-${tag}`, "agency_accountant");
  const consultant = await agencyUser(agency, `acm-consultant-${tag}`, "agent");
  const ended = newAgency(`ZZ E2E ACM Ended ${tag}`);
  const endedAdmin = await agencyUser(ended, `acm-ended-admin-${tag}`, "agency_admin");
  // one student of the consultant: application, enrolment, a $1,150 tuition invoice, paid by bank transfer (not reconciled yet)
  const course = `course-acm-e2e-${tag}`;
  const ids = rows(sql(`
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
values ('${course}', '${course}', 'ZZE${tag.slice(0, 4).toUpperCase()}', 'ZZ E2E ACM course ${tag}', 'Published', 'Face to Face', '0403', '332211', 'Certificate III');
-- COMMISSION-IN-PLANS: a library plan for the course with Commission eligible = Yes
insert into public.payment_plan_templates(name, course_id, course_ids, instalments, schedule, status, commission_eligible, amount_cents, frequency)
values ('ZZ E2E ACM library ${tag}', '${course}', array['${course}'], 2, 'months', 'active', true, 115000, 'monthly');
set session_replication_role = replica;
with s as (insert into public.enrollment_students(agency_id, full_name, email, residency_status) values ('${agency}', 'Zz E2e Acm ${tag}', 'acm.e2e.${tag}@example.test', 'international') returning id),
a as (insert into public.enrollment_applications(agency_id, assigned_agent_id, student_id, student_name, student_email, status, submitted_at, reference, data)
      select '${agency}', '${consultant.profile}', s.id, 'Zz E2e Acm ${tag}', 'acm.e2e.${tag}@example.test', 'enrolled', now() - interval '20 days', 'ZZ-E2E-ACM-${tag}', '{"values": {}}' from s returning id, student_id),
at as (insert into public.acm_attributions(application_id, agency_id, consultant_profile_id, assigned_at, source, reason) select id, '${agency}', '${consultant.profile}', now() - interval '20 days', 'application', 'Application created' from a),
i as (insert into public.course_intakes(course_id, start_date, label, study_load) values ('${course}', current_date - 10, 'ZZ E2E ACM intake', 'coe') returning id),
e as (insert into public.intake_enrolments(intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date, actual_start_date)
      select i.id, a.student_id, a.id, '${course}', 'CoE', 'active', current_date - 10, current_date - 10, current_date - 10, current_date - 10 from i, a returning id, student_id),
pl as (insert into public.student_payment_plans(student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status, commission_eligible)
      select e.student_id, e.id, '${course}', 'ZZ E2E ACM plan', 230000, current_date - 10, 'active', true from e returning id),
v as (insert into public.student_invoices(student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind)
      select e.student_id, e.id, '${course}', 'ZZE2E-${tag}', current_date - 10, current_date, 'aud', 115000, 115000, 0, 'manual', 'tuition' from e returning id, student_id, intake_enrolment_id),
p as (insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, intake_enrolment_id, invoice_id)
      select 'other', gen_random_uuid(), 'ZZ E2E ACM receipt', 115000, 115000, 'aud', 'paid', now() - interval '1 hour', 'manual', v.student_id, v.intake_enrolment_id, v.id from v returning id, invoice_id),
al as (insert into public.payment_allocations(payment_id, invoice_id, amount_cents) select p.id, p.invoice_id, 115000 from p returning payment_id),
-- the student's plan: instalment 1 is the paid invoice, instalment 2 is still to come; both commission eligible (the plan's switch)
pi as (insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date, invoice_id, stage, kind, commission_eligible)
      select pl.id, k, 115000, current_date - 10 + 30 * (k - 1), current_date + 30 * (k - 1), case when k = 1 then v.id end, case when k = 1 then 'paid' else 'scheduled' end, 'tuition', true
      from pl, v, generate_series(1, 2) k returning id)
select (select id from e) || ',' || (select payment_id from al);
set session_replication_role = origin;`));
  const [enrolment, payment] = ids[ids.length - 1].split(",");
  const rule = one(sql(`select id from public.acm_regulatory_rules where rule_code = 'NC-STD4-ONSHORE-TRANSFER' order by version desc limit 1`));
  // the agreement (Admin), the 30% tuition rate (CEO), GST not applicable (Accountant), the student's plan commission eligible (seeded) and the
  // Standard 4 assessment documented (RTO Manager); then the Accountant reconciles the receipt, builds the batches and sends the CB to the agency
  as(ceo.id, `select public.acm_agreement_save('${agency}', '{"signedAt": "2025-12-01", "startDate": "2026-01-01", "endDate": "2027-12-31", "activate": true}')`);
  as(ceo.id, `select public.acm_agreement_save('${ended}', jsonb_build_object('signedAt', '2024-12-01', 'startDate', '2025-01-01', 'endDate', public.course_intake_today() - 1, 'activate', true))`);
  as(ceo.id, `select public.acm_rate_save('${agency}', '{"effectiveFrom": "2026-01-01", "reason": "E2E 30% tuition", "scope": "new", "confirm": true, "categories": {"tuition": {"enabled": true, "percent": 30}}}')`);
  as(acct.id, `select public.acm_tax_save('${agency}', '{"treatment": "na", "effectiveFrom": "2026-01-01", "verify": true, "evidence": "E2E: not registered for GST"}')`);
  as(rto.id, `select public.acm_regulatory_decide('${enrolment}', '${rule}', 'not_engaged', 'No previous study with an Australian registered provider', 'E2E student declaration')`);
  as(acct.id, `select public.acm_payment_reconcile('${payment}', 'E2E bank statement line')`);
  const generated = as(acct.id, `select public.acm_batch_generate('${agency}', public.course_intake_today())`);
  const cb = (JSON.parse(generated).batches as Array<{ id: string; type: string; status: string }>).find((b) => b.type === "CB" && b.status === "draft")?.id;
  if (!cb) throw new Error(`no CB batch: ${generated}`);
  as(acct.id, `select public.acm_batch_submit('${cb}')`);
  seed = { ceo: ceo.id, acct: acct.id, rto: rto.id, rtoEmail: rto.email, cb, ceoEmail: ceo.email, acctEmail: acct.email, agency, adminEmail: admin.email, accountantEmail: accountant.email,
    consultantEmail: consultant.email, endedAdminEmail: endedAdmin.email, enrolment, payment, ended };
});

async function signIn(page: Page, email: string) {
  await signOutEverywhere(page).catch(() => undefined);
  await signInThroughTheForm(page, email);
}

test("SLIT: the Commissions page shows the agency, its rate and the batch sent for approval", async ({ page }) => {
  await signIn(page, seed.acctEmail);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/finance/commissions?view=batches");
  await expect(page.getByTestId("acm-batches")).toContainText(/CB_/);
  await expect(page.getByTestId("acm-batches")).toContainText(/\$345\.00/);
  await shot(page, "acm-staff-batches");
  await page.goto("/admin/finance/commissions?view=agencies");
  await expect(page.getByText(`ZZ E2E ACM Agency ${tag}`).first()).toBeVisible();
  // COMMISSION-IN-PLANS: no Eligibility view in Commissions any more
  await expect(page.getByTestId("commissions-page").getByText("Eligibility", { exact: true })).toHaveCount(0);
});

test("RTO Manager who is a CMS Editor: opens Commissions and a batch drawer, also over another screen", async ({ page }) => {
  await signIn(page, seed.rtoEmail);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/finance/commissions?view=batches");
  await expect(page.getByTestId("acm-batches")).toContainText(/CB_/);
  await page.getByTestId("acm-batches").getByText(/CB_/).first().click();
  await expect(page.getByTestId("acm-batch-panel")).toBeVisible();
  await expect(page.getByTestId("acm-batch-name")).toContainText(/CB_/);
  // the record drawer over another screen (links from Approvals / the student record open it this way)
  await page.goto(`/admin/finance/payments?view=approvals&drawer=${encodeURIComponent(`/admin/finance/commissions?view=batches&open=${seed.cb}`)}`);
  await expect(page.getByTestId("acm-batch-name")).toContainText(/CB_/);
  await expect(page).toHaveURL(/\/admin\/finance\/payments\?view=approvals&drawer=/);
  await shot(page, "acm-rto-editor-drawer");
});

test("agency drawer: badges, setup checklist, tabs, tiles that open the report, visibility switches", async ({ page }) => {
  // the Accountant (also a CMS Admin): a fully set-up agency has no checklist; all five switches start Off
  await signIn(page, seed.acctEmail);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.agency}`);
  const panel = page.getByTestId("acm-agency-panel");
  await expect(panel.getByRole("heading", { name: `ZZ E2E ACM Agency ${tag}` })).toBeVisible();
  await expect(page.getByTestId("acm-agency-applications")).toHaveText("New applications allowed");
  await expect(panel).toContainText(/Agreement active until/);
  await expect(page.getByTestId("acm-setup-checklist")).toHaveCount(0);
  // Overview: the money (the CB sent for approval is waiting, not yet payable) and the last batch
  await expect(page.getByTestId("acm-money-waiting")).toContainText("$345.00");
  await expect(page.getByTestId("acm-money-payable")).toContainText("$0.00");
  await expect(page.getByTestId("acm-money-last")).toContainText(/CB_/);
  await expect(panel.getByText("Applications (last 12 months)")).toHaveCount(0);
  await shot(page, "acm-agency-drawer-overview");
  // ACM-DRAWER-SIMPLIFY: no Risk & compliance tab; "Commission rate" with the GST choice (no tax profile section); "Users & logs" with the History
  await expect(panel.getByRole("button", { name: "Risk & compliance" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Commission rate" }).click();
  await expect(page.getByTestId("acm-rates")).toContainText("Not GST registered");
  await expect(page.getByTestId("acm-tax")).toHaveCount(0);
  await expect(page.getByTestId("acm-withholding-note")).toContainText("pending the accounting firm");
  await shot(page, "acm-agency-drawer-rate");
  await panel.getByRole("button", { name: "Users & logs" }).click();
  await expect(page.getByTestId("acm-agency-history")).toContainText("Rate confirmed (CEO)");
  await page.getByTestId("acm-history-type").selectOption("agreement");
  await expect(page.getByTestId("acm-agency-history")).toContainText("Agreement version recorded");
  await expect(page.getByTestId("acm-agency-history")).not.toContainText("Rate confirmed (CEO)");
  await shot(page, "acm-agency-drawer-history");
  await panel.getByRole("button", { name: "Payments" }).click();
  await expect(page.getByTestId("acm-config")).toContainText("30 days after a valid invoice");
  await expect(page.getByTestId("acm-config")).toContainText("AUD");
  await panel.getByRole("button", { name: "Portal visibility" }).click();
  await expect(panel.getByRole("switch")).toHaveCount(5);
  for (const sw of await panel.getByRole("switch").all()) await expect(sw).toHaveAttribute("aria-checked", "false");
  await shot(page, "acm-agency-drawer-visibility");
  // the agency whose agreement ended: paused, with the reason, and the checklist (agreement and rate missing)
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.ended}`);
  await expect(page.getByTestId("acm-agency-applications")).toHaveText("New applications paused");
  await expect(page.getByTestId("acm-setup-checklist")).toBeVisible();
  await expect(page.getByTestId("acm-setup-step-1")).toHaveAttribute("data-done", "no");
  await expect(page.getByTestId("acm-setup-step-2")).toHaveAttribute("data-done", "no");
  // one orange button for the next step; the later steps are greyed until the one before is done
  // ACM-AGREEMENTS-ESIGN: step 1 is the Agreement tab's own button: the ended agreement's renewal goes to the agency admin for signature
  await expect(page.getByTestId("acm-setup-step-1").getByTestId("acm-esign-send")).toHaveText("Send renewal for signature");
  await expect(page.getByTestId("acm-setup-step-1").getByTestId("acm-esign-send")).toBeEnabled();
  await expect(page.getByTestId("acm-setup-step-2").getByTestId("acm-rate-new")).toBeDisabled();
  await expect(page.getByTestId("acm-setup-step-2")).toContainText("After step 1");
  await shot(page, "acm-agency-drawer-checklist");
  // the Agreement tab: what happens next, the renewal and the CEO's temporary extension side by side, the upload for outside agreements
  await page.getByTestId("acm-agency-panel").getByRole("button", { name: "Agreement", exact: true }).click();
  await expect(page.getByTestId("acm-esign-status")).toContainText("expired");
  // AGREEMENT-PERIOD-RENEWAL: expired without a signed renewal: paused, with the date
  await expect(page.getByTestId("acm-esign-status")).toContainText(/Agreement expired on \d{2}\/\d{2}\/\d{4}: renewal not signed\. New applications are paused/);
  await expect(page.getByTestId("acm-agency-applications")).toHaveText("New applications paused");
  await expect(page.getByTestId("acm-agency-panel")).toContainText(/Agreement expired on \d{2}\/\d{2}\/\d{4}: renewal not signed/);
  await expect(page.getByTestId("acm-esign-admin")).toContainText("signs in to the agency portal"); // the agency admin (point of contact) receives the renewal P06
  await expect(page.getByTestId("acm-esign").getByTestId("acm-esign-send")).toHaveText("Send renewal for signature");
  await expect(page.getByTestId("acm-extension")).toBeDisabled(); // the CEO's own action
  await expect(page.getByTestId("acm-esign")).toContainText("Temporary extension (CEO)");
  // "Record an agreement version" is behind a small link (agreements are e-signed; an upload is the exception)
  await expect(page.getByTestId("acm-agreement-new")).toHaveCount(0);
  await shot(page, "acm-agency-drawer-agreement");
  await page.getByTestId("acm-agreement-upload-link").click();
  await expect(page.getByTestId("acm-agreement-new")).toBeEnabled();
  await expect(page.getByTestId("acm-recovery-set")).toBeVisible(); // recorded outside Skyline: recovery set by hand
  // a money tile opens the matching report for this agency
  await page.getByTestId("acm-agency-panel").getByRole("button", { name: "Overview" }).click();
  await page.getByTestId("acm-money-waiting").click();
  await expect(page).toHaveURL(new RegExp(`view=reports&report=R10&agency=${seed.ended}`));
  await expect(page.getByTestId("acm-report-code")).toHaveValue("R10");
  await page.getByTestId("acm-report-run").click();
  await expect(page.getByTestId("acm-report-result")).toContainText("R10");
  // the CEO (allowed, like Admin and RTO Manager) switches one on, with a reason
  await signIn(page, seed.ceoEmail);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.agency}`);
  await page.getByTestId("acm-agency-panel").getByRole("button", { name: "Portal visibility" }).click();
  await page.getByRole("switch", { name: "Agency admin can see students' course progress" }).click();
  await expect(page.getByTestId("acm-visibility-save")).toBeDisabled();
  await page.getByTestId("acm-visibility-reason").fill("E2E: agreed with the agency");
  await page.getByTestId("acm-visibility-save").click();
  await expect(page.getByTestId("acm-visibility-save")).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Agency admin can see students' course progress" })).toHaveAttribute("aria-checked", "true");
  expect(sql(`select admin_course from public.acm_visibility where agency_id = '${seed.agency}' order by id desc limit 1`)).toContain("t");
  // the CEO sets the rate with its GST choice (like the F04): Confirm stays greyed with a red "Fill in" line until Commission %, the GST choice and Reason are filled
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.ended}&tab=rates`);
  await page.getByTestId("acm-rates").getByTestId("acm-rate-new").click();
  await expect(page.getByTestId("acm-rate-new-confirm")).toBeDisabled();
  await expect(page.getByTestId("acm-rate-new-missing")).toHaveText("Fill in: Commission %, Commission is, Reason");
  await expect(page.getByTestId("acm-rate-new-missing")).toHaveCSS("color", "rgb(185, 28, 28)");
  await page.getByTestId("acm-rate-new-tuition").fill("30");
  await page.getByTestId("acm-rate-new-gst-exclusive").click();
  await expect(page.getByTestId("acm-rate-new-gst-exclusive")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("acm-rate-new-confirm")).toBeDisabled();
  await expect(page.getByTestId("acm-rate-new-missing")).toHaveText("Fill in: Reason");
  await shot(page, "acm-agency-rate-form");
  await page.getByTestId("acm-rate-new-gst-na").click();
  await page.getByTestId("acm-rate-new-reason").fill("E2E: 30% tuition, not GST registered");
  await expect(page.getByTestId("acm-rate-new-confirm")).toBeEnabled();
  await page.getByTestId("acm-rate-new-confirm").click();
  await expect(page.getByTestId("acm-rates")).toContainText("Not GST registered");
  expect(sql(`select status || ':' || source || ':' || treatment from public.acm_tax_profiles where agency_id = '${seed.ended}' order by version desc limit 1`)).toBe("verified:ceo:na");
});

test("ADDRESS-UNIT-EVERYWHERE: an agency branch keeps the unit before the street, once", async ({ page }) => {
  await signIn(page, seed.acctEmail); await expect(page).toHaveURL(/\/admin/);
  await playAddressSearch(page, "SHOP 5 200-210 SPENCER ST, MELBOURNE VIC 3000");
  await page.goto(`/admin/agencies/${seed.agency}?tab=agents`); const drawer = page.getByTestId("branch-drawer");
  await page.getByTestId("branch-add").click(); await page.getByTestId("branch-name").fill(`ZZ Unit ${tag}`);
  await page.locator("#branch-address").fill("200 Spencer St"); await page.locator("#branch-address-results").getByRole("option").first().click();
  await expect(page.locator("#branch-address")).toHaveValue("Shop 5, 200-210 Spencer St"); await shot(page, "branch-address-unit");
  await page.getByTestId("branch-save").click(); await expect(drawer).toHaveCount(0);
  expect(sql(`select street || '|' || address from public.agency_branches where agency_id = '${seed.agency}' and name = 'ZZ Unit ${tag}'`)).toBe("Shop 5, 200-210 Spencer St|Shop 5, 200-210 Spencer St, Melbourne VIC 3000");
});

test("agency administrator: Commissions in the menu, reviews the CB and approves it (the batch locks)", async ({ page }) => {
  await signIn(page, seed.adminEmail);
  await expect(page).toHaveURL(/\/agency/);
  await expect(page.getByRole("link", { name: "Commissions" }).first()).toBeVisible();
  await page.goto("/agency/commissions?view=batches");
  await expect(page.getByTestId("agency-commissions")).toBeVisible();
  await page.getByTestId("acm-batches").getByText(/CB_/).first().click();
  await expect(page).toHaveURL(/open=/);
  await expect(page.getByTestId("acm-batch-decide")).toBeVisible();
  await page.getByTestId("acm-batch-approve").click();
  await page.getByTestId("acm-batch-approve-confirm").click();
  await expect.poll(() => sql(`select status from public.acm_batches where agency_id = '${seed.agency}' and type = 'CB'`)).toBe("locked");
  await shot(page, "acm-agency-approved");
});

test("agency accountant: lands on Commissions, sees only Commissions and Support tickets, other pages lead back", async ({ page }) => {
  await signIn(page, seed.accountantEmail);
  await expect(page).toHaveURL(/\/agency\/commissions/);
  await expect(page.getByRole("heading", { name: "Commissions" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Support tickets" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Applications$/ })).toHaveCount(0);
  await page.goto("/agency/applications");
  await expect(page).toHaveURL(/\/agency\/commissions/);
  await page.goto("/agency/commissions?view=batches");
  await expect(page.getByTestId("acm-batches")).toContainText(/CB_/);
});

test("consultant: the Agency hub has no batches, payments or bank details", async ({ page }) => {
  await signIn(page, seed.consultantEmail);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/commissions");
  await expect(page.getByRole("heading", { name: "Agency hub" })).toBeVisible();
  for (const name of ["Batches", "Bank details", "Negative balance", "Variations"]) await expect(page.getByRole("tab", { name })).toHaveCount(0);
  await page.goto("/agency/commissions?view=batches");
  await expect(page.getByTestId("acm-batches")).toHaveCount(0);
});

test("agreement renewal: the reminder's Send renewal opens the P06 step with the period; progress, Cancel", async ({ page }) => {
  await signIn(page, seed.acctEmail); // a CMS Admin
  await expect(page).toHaveURL(/\/admin/);
  // an agreement in force (not yet expiring) can be renewed early: the main action of the Agreement tab
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.agency}&tab=agreement`);
  await expect(page.getByTestId("acm-esign").getByTestId("acm-esign-send")).toHaveText("Send renewal for signature");
  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.ended}&tab=agreement&renew=1`);
  const dialog = page.getByTestId("send-agreement-dialog");
  await expect(dialog).toBeVisible();
  const today = sql("select to_char(public.course_intake_today(), 'YYYY-MM-DD')").trim();
  const end = sql("select to_char(public.agent_agreement_expiry(public.course_intake_today()), 'YYYY-MM-DD')").trim();
  await expect(page.getByTestId("onboarding-commencement")).toHaveValue(today); // the day after the expired end, not before today
  await expect(page.getByTestId("onboarding-end")).toHaveValue(end); // + 2 years (Business Rules)
  await expect(page.getByTestId("onboarding-period-note")).toContainText(/Term: .* to .* · Version 2/);
  await expect(page.getByTestId("agreement-preview")).toBeVisible();
  await page.getByTestId("onboarding-end").fill(`${Number(today.slice(0, 4)) + 2}-12-31`);
  await expect(page.getByTestId("onboarding-period-note")).toContainText(`to 31/12/${Number(today.slice(0, 4)) + 2}`);
  await shot(page, "acm-renewal-send-period");
  expect(sql(`select stage || ':' || agreement_version || ':' || (commencement_date = public.course_intake_today()) from public.agency_onboarding where agency_id = '${seed.ended}' and renewal_of_agreement is not null order by created_at desc limit 1`).trim()).toBe("references_approved:2:true");
  await page.getByRole("dialog").filter({ has: dialog }).getByRole("button", { name: "Cancel", exact: true }).click();
  // the Agreement tab: the prepared renewal with its period, Set the period and send, Cancel
  await expect(page.getByTestId("acm-esign-status")).toContainText(/Renewal ready: send the next P06 to .*\. Version 2: \d{2}\/\d{2}\/\d{4} to \d{2}\/\d{2}\/\d{4}\./);
  await expect(page.getByTestId("acm-renewal-continue")).toBeEnabled();
  await shot(page, "acm-renewal-prepared");
  await page.getByTestId("acm-renewal-cancel").click();
  await page.getByTestId("acm-renewal-cancel-reason").fill("E2E: renewal prepared by mistake");
  await page.getByTestId("acm-renewal-cancel-confirm").click();
  await expect(page.getByTestId("acm-esign-status")).toContainText(/Agreement expired on .*: renewal not signed/);
  expect(sql(`select stage from public.agency_onboarding where agency_id = '${seed.ended}' and renewal_of_agreement is not null order by created_at desc limit 1`).trim()).toBe("cancelled");
});

test("an agency whose agreement ended cannot start a new application (clear message)", async ({ page }) => {
  await signIn(page, seed.endedAdminEmail);
  await expect(page).toHaveURL(/\/agency/);
  await page.goto("/agency/applications/new");
  await expect(page.getByTestId("agreement-blocked")).toContainText(/paused/i);
  await expect(page.getByTestId("agreement-blocked")).toContainText(/Agreement expired on \d{2}\/\d{2}\/\d{4}: renewal not signed/);
  await shot(page, "acm-agreement-blocked");
});

test("student record: the Commission tab shows the agency, the Standard 4 decision and the commission", async ({ page }) => {
  await signIn(page, seed.ceoEmail);
  await expect(page).toHaveURL(/\/admin/);
  const student = sql(`select student_id from public.intake_enrolments where id = '${seed.enrolment}'`);
  await page.goto(`/admin/students/${student}?tab=commission`);
  await expect(page.getByTestId("enrolment-commission")).toContainText(`ZZ E2E ACM Agency ${tag}`);
  await expect(page.getByTestId("enrolment-std4")).toContainText(/Restriction not engaged/);
  await expect(page.getByTestId("enrolment-commission")).toContainText(/\$345\.00/);
});

// PAYMENTS-LAYOUT (owner 2026-12-18): a student's Payments (wider drawer): Non-tuition fees, Tuition fees (payment plan), Other fees, then the
// records; the plan's instalments with their status badges
test("PAYMENTS-LAYOUT: the Payments tab shows Non-tuition fees, Tuition fees (payment plan), then Other fees", async ({ page }) => {
  await signIn(page, seed.ceoEmail);
  await expect(page).toHaveURL(/\/admin/);
  const student = sql(`select student_id from public.intake_enrolments where id = '${seed.enrolment}'`);
  await page.goto(`/admin/students/${student}?tab=fees`);
  const card = page.getByTestId("student-payments");
  await expect(card.locator('[data-testid^="payments-section-"]')).toHaveCount(4, { timeout: 30_000 }); // PAYMENTS-ROWS (2026-12-21) added Scholarships before Other fees
  expect(await card.locator('[data-testid^="payments-section-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")))).toEqual([
    "payments-section-non-tuition", "payments-section-tuition", "payments-section-scholarships", "payments-section-other"]);
  await expect(card.getByTestId("payments-section-tuition").getByTestId("payments-instalments")).toBeVisible();
  await expect(card.getByTestId("payments-records")).toBeVisible();
  // PAYMENTS-DECLUTTER (owner 2026-12-18): Record payment / Propose change / Add scholarship stay as buttons; the rest are in "More".
  const plan = page;
  await expect(plan.getByRole("button", { name: /^(Create invoice|Add fee|Place hold|Refund request|Allow bank transfer)$/ })).toHaveCount(0);
  await plan.getByRole("button", { name: "More payment actions" }).first().click();
  await expect(plan.getByRole("menuitem", { name: /Add fee/ })).toBeVisible();
  await shot(page, "payments-more-menu");
  await page.keyboard.press("Escape");
  await shot(page, "payments-layout");
});

// COMMISSION-IN-PLANS (owner 2026-12-11): the library plan's switch, each instalment's switch on Fees & payments, the change with its reason,
// and the plan's and the agency's history
test("payment plans: the library plan has no commission setting (SCOPE-END); the CEO turns an instalment off with a reason; both histories show it", async ({ page }) => {
  await signIn(page, seed.ceoEmail);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/finance/payments?view=library");
  const row = page.getByTestId("library-row").filter({ hasText: `ZZ E2E ACM library ${tag}` });
  // SCOPE-END + COURSE-SETUP (owner 2026-12-18): library plans carry no commission setting; commission is switched per instalment below.
  await expect(row).toBeVisible();
  await expect(row.getByTestId("library-row-commission")).toHaveCount(0);
  await row.click();
  await expect(page.getByTestId("library-commission-yes")).toHaveCount(0);
  await shot(page, "acm-library-no-commission");

  const student = sql(`select student_id from public.intake_enrolments where id = '${seed.enrolment}'`);
  await page.goto(`/admin/students/${student}?tab=fees`);
  const card = page.getByTestId("student-payments");
  await expect(card.getByTestId("payments-commission-toggle")).toHaveCount(2);
  await expect(card.getByTestId("payments-commission-state")).toHaveText(["On", "On"]);
  await card.getByTestId("payments-commission-toggle").nth(1).click();
  await expect(page.getByTestId("payments-commission-missing")).toHaveText("Fill in: Reason");
  await expect(page.getByTestId("payments-dialog-submit")).toBeDisabled();
  await page.getByTestId("payments-commission-scope-later").check();
  await page.getByTestId("payments-commission-reason").fill("Visa status changed");
  await page.getByTestId("payments-commission-evidence").fill("E2E Home Affairs letter");
  await shot(page, "acm-instalment-commission-drawer");
  await page.getByTestId("payments-dialog-submit").click();
  await expect(card.getByTestId("payments-commission-state")).toHaveText(["On", "Off"]);
  await card.getByTestId("payments-history").locator("summary").click();
  await expect(card.getByTestId("payments-commission-log")).toContainText("Visa status changed");
  await expect(card.getByTestId("payments-commission-log")).toContainText("instalment 2");
  await shot(page, "acm-instalment-commission-off");

  await page.goto(`/admin/finance/commissions?view=agencies&open=${seed.agency}&tab=users`);
  await page.getByTestId("acm-history-type").selectOption("commission");
  await expect(page.getByTestId("acm-agency-history")).toContainText("Commission turned off (payment plan)");
  await expect(page.getByTestId("acm-agency-history")).toContainText("Visa status changed");
});
