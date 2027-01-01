import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { parseGeoscapeResponse } from "../supabase/functions/_shared/validation/address";
import { E2E_ANON_KEY, E2E_API_URL, E2E_DB_CONTAINER, E2E_MAIL_URL, E2E_POSTMARK_MOCK_URL, E2E_SERVICE_KEY, assertLocalOnly } from "./env";

assertLocalOnly();

/** MULTI-TENANT: a page sends its own web address with every request (src/lib/tenantHost.ts); the requests a test makes itself do the same. */
const SITE_HOST = "127.0.0.1", plainFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(E2E_API_URL)) return plainFetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!headers.has("x-tenant-domain")) headers.set("x-tenant-domain", SITE_HOST);
  return plainFetch(input, { ...init, headers });
};

export const PASSWORD = "Correct-Horse-9-Battery";
export const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
/** A fixture file the lab's mock reader recognises as the given staff document type (staff-onboarding checks every upload's contents since v7). */
const LAB_TYPE: Record<string, string> = { Passport: "Passport", Visa: "Australian Visa", English: "English Evidence", Academic: "Academic", "Driving Licence": "Driving Licence", "Health Insurance": "Health Insurance" };
/** `holder`: the name printed on the file, compared with the person's first name until the passport is read, then with the passport's (the lab's is PASSPORT READER). */
export const pdfFor = (category: string, holder = "") => Buffer.from(`%PDF-1.4\n%lab-category:${LAB_TYPE[category] ?? "Other"}\n${holder ? `%lab-holder:${holder}\n` : ""}1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
export const NEUTRAL_EMAIL = "This email can't be used. Sign in or contact the administrator.";
export const NEUTRAL_PHONE = "This number can't be used. Sign in or contact the administrator.";

let counter = 0;
const run = `${Date.now().toString(36)}`;
/** The address-search function answers these addresses, written as the real service writes them ("UNIT 801 200 SPENCER ST, MELBOURNE VIC 3000"), read by the shared reader (ADDRESS-UNIT-EVERYWHERE). */
export async function playAddressSearch(page: Page, ...formatted: string[]) {
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("**/functions/v1/address-search*", (route) => route.request().method() === "OPTIONS" ? route.fulfill({ status: 200, headers, body: "" })
    : route.fulfill({ status: 200, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ ok: true, suggestions: parseGeoscapeResponse({ results: formatted.map((x) => ({ formatted: x })) }) }) }));
}
/** A unique address and a unique Australian mobile (local form 04xxxxxxxx and E.164 +614xxxxxxxx) for every call. */
export function person(label: string) {
  counter += 1;
  // 040 to 043 only: every number of these ranges is a valid mobile (others are not, so tests failed at some hours)
  const digits = String((Date.now() + counter * 7) % 40_000_000).padStart(8, "0");
  return { email: `${label.toLowerCase()}.${run}.${String(counter).padStart(4, "0")}@example.test`, phone: `+614${digits}`, local: `04${digits}` };
}

/** Runs SQL as postgres in the LOCAL database container and returns the trimmed output. */
/**
 * UI-SELECT: the real <select> behind a SearchableSelect. Labels and ids point at the dropdown's trigger button; the <select> that
 * holds the options and the value (and the data-testid) follows it. A locator that already is a <select> is returned as it is.
 */
export const selectOf = (target: Locator): Locator => target.locator("xpath=self::select | following-sibling::select[1]").first();
/**
 * Picks an option as a user does: opens the dropdown (its trigger, also when the locator is the <select> behind it) and clicks the
 * option, found by value, label (the option's text) or index (as selectOption counts them). A plain <select> uses selectOption.
 */
export async function choose(target: Locator, option: string | { label?: string; value?: string; index?: number }): Promise<void> {
  const isSelect = (await target.evaluate((el) => el.tagName)) === "SELECT";
  const trigger = isSelect ? target.locator("xpath=preceding-sibling::*[@data-select-trigger][1]") : target;
  if (isSelect && !(await trigger.count())) { await target.selectOption(option); return; }
  await trigger.click();
  const list = target.page().getByRole("listbox");
  // a string matches the value or the text, as selectOption does
  const q = (v: string) => v.replace(/"/g, '\\"');
  if (typeof option === "string") { await list.locator(`[role=option][data-value="${q(option)}"], [role=option][data-label="${q(option)}"]`).first().click(); await expect(list).toHaveCount(0); return; }
  const want = option;
  const row = want.value !== undefined ? list.locator(`[role=option][data-value="${want.value.replace(/"/g, '\\"')}"]`)
    : want.label !== undefined ? list.locator(`[role=option][data-label="${want.label.replace(/"/g, '\\"')}"]`)
    : list.locator(`[role=option][data-index="${want.index}"]`);
  await row.first().click();
  await expect(list).toHaveCount(0);
}

/**
 * MULTI-TENANT: the made-up records of the tests are SLIT's, so the setup says so (a record without an RTO is refused). Setup that writes with
 * the triggers off (session_replication_role = replica) also skips the trigger that names the RTO: in the lab the column then answers with the
 * setting only this helper's connection carries. The app's own requests never carry it, so an app path that forgets the RTO still fails.
 * E2E_RTO=<slug> runs the same tests for another RTO of the lab: the lab's address 127.0.0.1 must be that RTO's (scripts/multi-tenant/lab-rto.sql).
 */
let rto = "";
const lab = (args: string[], input?: string) => execFileSync("docker", ["exec", "-i", ...args], { input, encoding: "utf8" }).trim();
export function rtoOf(): string {
  if (rto) return rto;
  const psql = [E2E_DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"];
  lab(psql, `do $e2e$ declare r record; begin
    for r in select a.attrelid::regclass t from pg_attribute a join pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p')
      where a.attname = 'tenant_id' and a.attnotnull and not a.atthasdef and a.atttypid = 'uuid'::regtype and c.relnamespace::regnamespace::text not in ('auth', 'storage', 'pg_catalog') loop
      execute format('alter table %s alter column tenant_id set default nullif(current_setting(''e2e.tenant_id'', true), '''')::uuid', r.t);
    end loop; end $e2e$;`);
  rto = lab(psql, `select t.id from public.tenants t join public.tenant_domains d on d.tenant_id = t.id and d.hostname = '${SITE_HOST}' where ${process.env.E2E_RTO ? `t.slug = '${process.env.E2E_RTO.replace(/[^a-z0-9-]/g, "")}'` : "t.is_founding"}`);
  if (!rto) throw new Error("The lab's address belongs to another RTO: run scripts/multi-tenant/lab-rto.sql first.");
  return rto;
}

const runSql = (query: string, more: string[] = []) => execFileSync("docker", ["exec", "-i", "-e", `PGOPTIONS=-c app.tenant_id=${rtoOf()} -c e2e.tenant_id=${rtoOf()}`, E2E_DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", ...more], { input: query, encoding: "utf8", stdio: "pipe" }).trim();
/**
 * Runs as the lab's owner, who sees every RTO. For another RTO than the first (E2E_RTO) "the attendance letter" would then also find SLIT's, so a
 * statement about the app's own rows runs as the lab's role that row security holds to this RTO (scripts/multi-tenant/lab-rto.sql); what that role may not do is done as the owner.
 */
export function sql(query: string): string {
  if (process.env.E2E_RTO && !/\bcms_users\b|\b(auth|storage|vault|cron|net)\.|\bbegin\b|\balter\b|\btenancy\./i.test(query)) {
    try { return runSql(`set role lab_rto;\n${query.replace(/set session_replication_role = (replica|origin);?/g, "reset role; set session_replication_role = $1; set role lab_rto;")}`, ["-1", "-q"]); }
    catch (error) { if (!/permission denied|must be owner|row-level security/.test(String((error as { stderr?: string }).stderr ?? error))) throw error; }
  }
  return runSql(query);
}
const q = (value: string) => `'${value.replace(/'/g, "''")}'`;

export const anonClient = (): SupabaseClient => createClient(E2E_API_URL, E2E_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
export const serviceClient = (): SupabaseClient => createClient(E2E_API_URL, E2E_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

export async function createAuthUser(email: string, password = PASSWORD, metadata: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await serviceClient().auth.admin.createUser({ email, password, email_confirm: true, user_metadata: metadata });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message}`);
  return data.user.id;
}

export async function signedInClient(email: string, password = PASSWORD): Promise<SupabaseClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return client;
}

/** An administrator who can use the CMS: an Auth user with an Active Admin cms_users row. */
export async function createAdmin(label = "admin") {
  const { email } = person(label);
  const id = await createAuthUser(email);
  sql(`insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values (gen_random_uuid()::text, 'E2E Admin', ${q(email)}, 'Admin', 'Active', '${id}', false)`);
  return { email, id };
}

/** An existing student with a working sign-in (business, student record, portal profile and membership). */
export async function createStudentLogin(label = "student") {
  const { email, local } = person(label);
  const id = await createAuthUser(email);
  const agency = sql(`insert into public.agencies(name, code, status) values ('E2E business ${label}', 'E2E-' || substr(md5(random()::text), 1, 8), 'Active') returning id`).split("\n")[0];
  // AGENT-ONBOARDING-GATE (20261117220000): a business is operational only with an agreement; an uploaded one, as the SQL suites do
  sql(`insert into public.business_documents(business_id, kind, file_name, storage_path) values ('${agency}', 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/${agency}/agreement.pdf')`);
  const student = sql(`insert into public.enrollment_students(agency_id, full_name, email, phone) values ('${agency}', 'E2E Student', ${q(email)}, ${q(local)}) returning id`).split("\n")[0];
  const profile = sql(`insert into public.portal_profiles(auth_user_id, full_name, email, phone, status) values ('${id}', 'E2E Student', ${q(email)}, ${q(local)}, 'Active') returning id`).split("\n")[0];
  sql(`insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('${profile}', '${agency}', 'student', '${student}')`);
  return { email, local, id, agency, student };
}

/** An Editor: a CMS user who is not an Admin (HRMS is closed to them). */
export async function createEditor(label = "editor") {
  const { email } = person(label);
  const id = await createAuthUser(email);
  sql(`insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values (gen_random_uuid()::text, 'E2E Editor', ${q(email)}, 'Editor', 'Active', '${id}', false)`);
  return { email, id };
}

/**
 * Screenshots of a step, desktop (1440 wide) and mobile (390 wide), written to E2E_SHOTS_DIR (outside the repo) when it is set.
 * Without it nothing is written, so a normal run leaves no files behind.
 */
let shots = 0;
export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  shots += 1;
  const original = page.viewportSize();
  for (const [label, size] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(dir, `${String(shots).padStart(2, "0")}-${name}-${label}.png`), fullPage: true });
  }
  if (original) await page.setViewportSize(original);
}

/**
 * With E2E_SHOTS_DIR set, saves the markup of one element next to the screenshots (one tag per line), so two runs can be
 * compared character by character.
 */
export async function domSnapshot(page: Page, selector: string, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const html = await page.locator(selector).first().evaluate((el) => el.outerHTML);
  writeFileSync(path.join(dir, `dom-${name}.html`), html.split("><").join(">\n<"));
}

/**
 * With E2E_SHOTS_DIR set, puts two saved screenshots next to each other (student on the left, staff on the right) in one image,
 * compare-<name>.png. The screenshots are found by the end of their file name; a missing one skips the picture.
 */
export async function sideBySide(page: Page, name: string, title: string, left: string, right: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  const find = (suffix: string) => readdirSync(dir).filter((file) => file.endsWith(`${suffix}.png`) && !file.startsWith("compare-")).sort().pop();
  const a = find(left), b = find(right);
  if (!a || !b) return;
  const src = (file: string) => `data:image/png;base64,${readFileSync(path.join(dir, file)).toString("base64")}`;
  const view = await page.context().newPage();
  await view.setViewportSize({ width: 1600, height: 900 });
  await view.setContent(`<body style="margin:0;padding:24px;font-family:system-ui,sans-serif;background:#f4f4f5">
    <h1 style="font-size:20px;margin:0 0 16px">${title}</h1>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:start">
      <figure style="margin:0"><figcaption style="font-weight:600;margin-bottom:8px">Student wizard</figcaption><img src="${src(a)}" style="width:100%;border:1px solid #d4d4d8"></figure>
      <figure style="margin:0"><figcaption style="font-weight:600;margin-bottom:8px">Staff onboarding wizard</figcaption><img src="${src(b)}" style="width:100%;border:1px solid #d4d4d8"></figure>
    </div></body>`);
  await view.screenshot({ path: path.join(dir, `compare-${name}.png`), fullPage: true });
  await view.close();
}

/**
 * LOCAL ONLY: records a reading for a student application document straight in the lab database (no reader is called), so the
 * student wizard can be walked through. The test stops the browser's own call to portal-document-extract first.
 */
export function markStudentDocumentRead(applicationId: string, category: string, extracted: Record<string, string>): void {
  const extraction = { status: "unreviewed", extracted, confirmed: {}, source: { engine: "e2e-mock", parser: "document-extraction-v1" } };
  sql(`update public.enrollment_application_documents set metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{extraction}', ${q(JSON.stringify(extraction))}::jsonb)
    where application_id = '${applicationId}' and category = ${q(category)} and is_current`);
}

/** NEXT-NEVER-SAVES (owner 2026-12-30): three quick presses on Next on a slowed-down page, the last one while Save (or Send) is already shown; then held keys and the second click of a repeat on Save itself. Nothing may be saved: the caller looks in the database, and then really presses Save. */
export async function pressNextTooOften(page: Page, next: Locator, final: Locator, shot?: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  try {
    await expect(next).toBeEnabled(); await next.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); const was = (await next.boundingBox())!, x = was.x + was.width / 2, y = was.y + was.height / 2;
    await page.mouse.click(x, y); await page.mouse.click(x, y); await expect(final).toBeVisible({ timeout: 30_000 }); await expect(final).toBeEnabled();
    const apart = async (what: string) => { const b = (await final.boundingBox())!; expect(b.x + b.width <= was.x || b.x >= was.x + was.width || b.y + b.height <= was.y || b.y >= was.y + was.height, `${what}: ${JSON.stringify([was, b])}`).toBe(true); };
    await apart("never where Next stood"); await page.mouse.click(x, y); await page.waitForTimeout(1200); await page.mouse.click(x, y); await page.mouse.click(x, y, { clickCount: 3 }); await apart("nor later"); if (shot) await page.screenshot({ path: shot });
    // a key that was already down when Save got the focus
    for (const key of ["Enter", " "]) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.down(key); await final.focus(); for (let i = 0; i < 4; i++) await page.keyboard.down(key); await page.keyboard.up(key); }
    // the second and third click of a repeat, on Save itself
    await final.scrollIntoViewIfNeeded(); const at = (await final.boundingBox())!; await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); for (const clickCount of [2, 3]) { await page.mouse.down({ clickCount }); await page.mouse.up({ clickCount }); }
    await page.waitForTimeout(1500); await expect(final).toBeVisible(); await expect(final).toBeEnabled();
  } finally { await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await cdp.detach(); }
}

/** A box that is searched and picked (HR-JOB-FORM-TIDY: job title, department, manager): the row with this text, or the last row that adds it. */
export async function pick(scope: Page | Locator, testId: string, text: string): Promise<void> {
  const box = scope.getByTestId(testId), change = scope.getByTestId(`${testId}-change`); await expect(change.or(box).first()).toBeEnabled();
  if (await change.count()) await change.click();
  await box.fill(text); await scope.getByTestId(`${testId}-box`).getByRole("option").filter({ hasText: text }).first().click();
  // a lab with more than one division asks which one
  const division = scope.getByTestId(`${testId}-new-division`), value = scope.getByTestId(`${testId}-value`); await expect(value.or(division).first()).toBeAttached(); if (await division.count()) { await choose(division, { index: 1 }); await scope.getByTestId(`${testId}-new-save`).click(); }
  await expect(value).toContainText(text, { ignoreCase: true }); // the spelling already in use is kept
}
/** A department of HR settings for forms that are sent without a screen. */
export const labDepartment = (): string => sql("insert into hr.att_departments(division_id, name) select id, 'E2E Department' from hr.att_divisions where is_active order by created_at, id limit 1 on conflict do nothing; select id from hr.att_departments where name = 'E2E Department' limit 1").split("\n").at(-1)!;

/** The pay details an offer needs (hr_admin_onboarding_pay_save), as the admin form sends them. */
export async function payDetails(adminClient: SupabaseClient, profileId: string, over: Record<string, string> = {}): Promise<void> {
  const schedule = sql("select id from hr.pay_schedules where is_active order by name limit 1");
  const location = sql("with l as (insert into hr.locations(name) values ('E2E Campus') on conflict (tenant_id, lower(btrim(name))) do update set name = excluded.name returning id) select id from l");
  const { error } = await adminClient.rpc("hr_admin_onboarding_pay_save", { p_id: profileId, p_details: { jobTitle: "Trainer", employmentType: "full_time", startDate: inDays(21), payBasis: "hourly", rate: "42.50",
    payScheduleId: schedule, hoursPerWeek: "38", locationId: location, departmentId: labDepartment(), ...over } });
  if (error) throw new Error(`pay details: ${error.message}`);
}

/** YYYY-MM-DD `days` from today (UTC). */
export const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A real PDF (pdf-lib), and one whose trailer declares encryption (what a password-protected export looks like). */
export async function offerPdf(pages = 1): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage().drawText(`E2E offer page ${i + 1}`, { x: 50, y: 700 });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
export async function protectedPdf(): Promise<Buffer> {
  return Buffer.from((await offerPdf()).toString("latin1").replace(/trailer\s*<</, "trailer\n<< /Encrypt << /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>"), "latin1");
}

/* ------------------------------------------------------------------ HR mail (mock Postmark run by scripts/lab/staff-lab.mjs e2e) */

export interface MockMail { to: string; subject: string; text: string; html?: string | null; attachments: Array<{ Name: string; ContentType: string }> }
export async function hrMails(address?: string): Promise<MockMail[]> {
  const all = await (await fetch(`${E2E_POSTMARK_MOCK_URL}/__messages`)).json() as MockMail[];
  return address ? all.filter((m) => String(m.to).split(",").map((a) => a.trim()).includes(address)) : all;
}
/** The newest HR email to `address` whose subject matches, waiting a moment (mail is sent after the HTTP answer). */
export async function waitForHrMail(address: string, subject: RegExp): Promise<MockMail> {
  for (let i = 0; i < 60; i++) {
    const found = (await hrMails(address)).filter((m) => subject.test(m.subject)).at(-1);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No HR email "${subject}" for ${address}`);
}
export const linkToken = (text: string): string => decodeURIComponent(text.match(/#t=([A-Za-z0-9_%-]+)/)?.[1] ?? "");
/** "ok" sends; "fail" answers 422 Inactive recipient. */
export async function setHrMailMode(mode: "ok" | "fail"): Promise<void> { await fetch(`${E2E_POSTMARK_MOCK_URL}/__mode?m=${mode}`, { method: "POST" }); }

/* ------------------------------------------------------------------ staff flows through the real functions (no browser) */

export function resetRateLimits(): void {
  sql(`delete from public.public_assistant_rate_limits where bucket like 'staff-register:%' or bucket like 'staff-onboarding:%' or bucket like 'self-register:%';
    delete from hr.sign_rate where key like 'pay:%' or key like 'paylink:%'`);
}

/** The public application (staff-register), as the form sends it. Returns the profile id. */
export async function applyAsStaff(label: string): Promise<{ id: string; email: string; local: string }> {
  const who = person(label);
  const form = new FormData();
  for (const [k, v] of Object.entries({ action: "apply", firstName: "E2E", lastName: label, email: who.email, phone: who.phone, agreed: "true", captchaToken: "mock-ok", website: "" })) form.set(k, v);
  form.set("resume", new Blob([PDF], { type: "application/pdf" }), "cv.pdf");
  const res = await fetch(`${E2E_API_URL}/functions/v1/staff-register`, { method: "POST", body: form, headers: { apikey: E2E_ANON_KEY, "x-forwarded-for": `198.51.100.${(counter % 200) + 1}` } });
  if (res.status !== 200) throw new Error(`apply ${res.status} ${await res.text()}`);
  return { id: sql(`select id from hr.staff_profiles where email = ${q(who.email)}`), email: who.email, local: who.local };
}

export async function staffAdmin(client: SupabaseClient, body: Record<string, unknown> | FormData): Promise<Record<string, unknown>> {
  const { data, error } = await client.functions.invoke("staff-admin", { body });
  if (error) throw new Error(`staff-admin ${body instanceof FormData ? body.get("action") : body.action}: ${error.message}`);
  return data as Record<string, unknown>;
}

export async function onboard(body: Record<string, unknown>, file?: { bytes: Buffer; name: string; type?: string }): Promise<{ status: number; body: Record<string, unknown> }> {
  let init: RequestInit;
  if (file) {
    const form = new FormData();
    for (const [k, v] of Object.entries(body)) form.set(k, String(v ?? ""));
    form.set("file", new Blob([file.bytes], { type: file.type ?? "application/pdf" }), file.name);
    init = { method: "POST", body: form, headers: { apikey: E2E_ANON_KEY } };
  } else init = { method: "POST", body: JSON.stringify(body), headers: { apikey: E2E_ANON_KEY, "content-type": "application/json" } };
  const res = await fetch(`${E2E_API_URL}/functions/v1/staff-onboarding`, init);
  return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, unknown> };
}

/** Takes an applicant through the real functions to `target`, as admin `adminClient`. Citizen: three required documents. */
export async function staffAt(adminClient: SupabaseClient, label: string, target: "documents_submitted" | "offer_sent" | "offer_signed" | "active", role: "admin" | "trainer" = "trainer"): Promise<{ id: string; email: string; local: string; token: string; offerToken?: string }> {
  const p = await applyAsStaff(label);
  await staffAdmin(adminClient, { action: "send_invite", profileId: p.id, purpose: "documents" });
  const token = linkToken((await waitForHrMail(p.email, /your documents/i)).text);
  const saved = await onboard({ action: "save", t: token, patch: { first_name: "E2E", last_name: label, date_of_birth: "1990-05-06", address_street: "1 E2E St", address_suburb: "Melbourne", address_state: "VIC", address_postcode: "3000",
    address_country: "Australia", emergency_name: "Em", emergency_relationship: "Sibling", emergency_phone: "+61 422 333 444", is_australian_citizen: true, nationality: "Australian", passport_number: "PE1234567",
    tax_residency: "resident", tax_free_threshold: "yes", study_loan: "no", super_choice: "default" } });
  if (saved.status !== 200) throw new Error(`details: ${JSON.stringify(saved.body)}`);
  const bank = await onboard({ action: "bank_save", t: token, bank: { accountName: `E2E ${label}`, bsb: "062-000", accountNumber: "1234 4321" } });
  if (bank.status !== 200) throw new Error(`bank details: ${JSON.stringify(bank.body)}`);
  for (const [category, expiryDate] of [["Passport", inDays(1500)], ["Academic", ""], ["Health Insurance", inDays(300)]]) {
    const r = await onboard({ action: "upload", t: token, category, expiryDate }, { bytes: pdfFor(category), name: `${category}.pdf` });
    if (r.status !== 200) throw new Error(`upload ${category}: ${JSON.stringify(r.body)}`);
  }
  if ((await onboard({ action: "submit", t: token })).status !== 200) throw new Error("submit failed");
  for (const id of sql(`select id from hr.staff_documents where profile_id = '${p.id}' and is_current`).split("\n").filter(Boolean)) {
    const { error } = await adminClient.rpc("hr_admin_staff_document_review", { p_doc: id, p_decision: "approved", p_note: null });
    if (error) throw new Error(`review: ${error.message}`);
  }
  // Onboarding flow: the pay details come before any offer (documents approved + pay details = ready for the offer).
  await payDetails(adminClient, p.id);
  if (target === "documents_submitted") return { ...p, token };
  // An uploaded PDF sent by its own link (the path that needs no login); the browser journeys use the template + sign-in link.
  const form = new FormData();
  form.set("action", "offer_upload"); form.set("profileId", p.id); form.set("file", new Blob([await offerPdf()], { type: "application/pdf" }), "offer.pdf");
  await staffAdmin(adminClient, form);
  await staffAdmin(adminClient, { action: "offer_send", profileId: p.id });
  const offerToken = linkToken((await waitForHrMail(p.email, /offer letter from /i)).text);
  if (target === "offer_sent") return { ...p, token, offerToken };
  const signed = await onboard({ action: "offer_sign", t: offerToken, name: `E2E ${label}`, consent: true });
  if (signed.status !== 200) throw new Error(`sign: ${JSON.stringify(signed.body)}`);
  if (target === "offer_signed") return { ...p, token, offerToken };
  // Active at once: the email already has a confirmed login (like a student or agent).
  await createAuthUser(p.email);
  await staffAdmin(adminClient, { action: "activate", profileId: p.id, role, joiningDate: inDays(14), confirmAdmin: role === "admin" });
  return { ...p, token, offerToken };
}

/* ------------------------------------------------------------------ Auth mail (Mailpit) */

export async function clearMail(): Promise<void> { await fetch(`${E2E_MAIL_URL}/api/v1/messages`, { method: "DELETE" }); }

/** The /auth/v1/verify link in the newest Auth email to `address`. */
export async function latestLink(address: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const list = await (await fetch(`${E2E_MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json() as { messages?: Array<{ ID: string; Created: string }> };
    const newest = [...(list.messages ?? [])].sort((a, b) => Date.parse(b.Created) - Date.parse(a.Created))[0];
    if (newest) {
      const message = await (await fetch(`${E2E_MAIL_URL}/api/v1/message/${newest.ID}`)).json() as { HTML: string };
      const link = message.HTML.match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/)?.[1];
      if (link) return link.replace(/&amp;/g, "&");
    }
    // another RTO than the first sends these emails itself, from its own sender
    const own = process.env.E2E_RTO ? (await hrMails(address)).at(-1)?.text.match(/https?:\/\/\S*\/auth\/v1\/verify\S*/)?.[0] : undefined;
    if (own) return own;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No link arrived for ${address}`);
}
/** Follows an Auth verify link without a browser and returns where it lands, moved onto `baseURL` (the stack's site_url differs). */
export async function authLanding(verifyLink: string, baseURL: string): Promise<string> {
  const hop = await fetch(verifyLink.replace(/^https?:\/\/[^/]+/, E2E_API_URL), { redirect: "manual" });
  return (hop.headers.get("location") ?? "").replace(/^https?:\/\/[^/?#]+/, baseURL);
}

/* ------------------------------------------------------------------ browser */

export async function signInThroughTheForm(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Sign in" }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).last().click();
}

export async function signOutEverywhere(page: Page): Promise<void> {
  await page.evaluate(() => { try { window.localStorage.clear(); window.sessionStorage.clear(); } catch { /* ignore */ } });
  await page.context().clearCookies();
}

export async function signInAsAdmin(page: Page, email: string): Promise<void> {
  await signInThroughTheForm(page, email);
  await expect(page).toHaveURL(/\/admin/);
}

/** HR-SCREENS-FINISH: the next step is the button of the header, every other action is in its menu. Brings the action into view. */
export async function staffActionShown(page: Page, action: string) {
  const button = page.getByTestId(`staff-action-${action}`), more = page.getByTestId("staff-header").getByRole("button", { name: /^More for / });
  await expect(more.or(page.getByTestId("message-staff")).or(button).first()).toBeVisible();
  if (!(await button.isVisible()) && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
  await expect(button).toBeVisible();
  return button;
}
export const staffAction = async (page: Page, action: string) => (await staffActionShown(page, action)).click();
/** Every action offered now, the main one first. */
export async function staffActions(page: Page): Promise<string[]> {
  const more = page.getByTestId("staff-header").getByRole("button", { name: /^More for / });
  await expect(more).toBeVisible(); if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  await expect(page.getByRole("menu")).toBeVisible();
  const names = (await page.getByTestId("staff-header").locator("[data-testid^='staff-action-']").allInnerTexts()).map((t) => t.trim());
  await page.keyboard.press("Escape"); await expect(page.getByRole("menu")).toHaveCount(0);
  return names;
}
/** Runs one Employees action through its confirmation dialog. */
export async function employeeAction(page: Page, action: string, fill?: () => Promise<void>): Promise<void> {
  await staffAction(page, action);
  await expect(page.getByTestId("staff-action-dialog")).toBeVisible();
  if (fill) await fill();
  await page.getByTestId("staff-decision-confirm").click();
}
/** Opens a tab of the employee page (Details, Documents, Offer and pay, ..., Emails and history). */
export async function staffTab(page: Page, id: "details" | "documents" | "offer" | "emails"): Promise<void> {
  await page.getByTestId(`staff-tab-${id}`).click();
  await expect(page.getByTestId(`staff-tab-${id}`)).toHaveAttribute("aria-current", "page");
}
export async function expectStatus(page: Page, label: string): Promise<void> {
  // An active person's status is a list to change it from: the chosen one comes first.
  await expect(page.getByTestId("staff-detail-status")).toHaveText(label === "Active" ? /^Active/ : label);
}

/** Runs one Candidates action through its confirmation dialog (HR-02j). */
export async function candidateAction(page: Page, action: string, fill?: () => Promise<void>): Promise<void> {
  await page.getByTestId(`candidate-action-${action}`).click();
  await expect(page.getByTestId("candidate-dialog")).toBeVisible();
  if (fill) await fill();
  await page.getByTestId("candidate-confirm").click();
}

/**
 * The shared second half of the journey, from the emailed document link to My HR: details and documents on /staff/onboard (no login),
 * review, pay details, the offer letter from a template sent with the person's sign-in link (`office` is signed in as an
 * administrator), the person choosing their password on /staff/welcome and signing the offer on /staff, activation, and a fresh
 * sign-in. Used by the Enroll now journey and the Careers journey. Each step is screenshotted when E2E_SHOTS_DIR is set.
 */
export async function journeyFromDocumentLink(visitor: Page, office: Page, baseURL: string, who: { email: string; profileId: string; fullName: string; street: string; jobTitle?: string }): Promise<void> {
  const token = linkToken((await waitForHrMail(who.email, /your documents/i)).text);

  // The applicant's wizard on /staff/onboard (no login): every document on one screen, details read from them, the rest typed, tax, review.
  await visitor.goto(`/staff/onboard#t=${token}`);
  await expect(visitor.getByTestId("staff-step-documents")).toBeVisible();
  expect(visitor.url()).not.toContain(token);
  await shot(visitor, "staff-wizard-documents");
  // UPLOAD-ALL-ONLY (2026-12-09): one button for every document; each file is scanned and goes to its place. Whether they are a citizen is read from the passport.
  await expect(visitor.getByTestId("staff-citizen-ask")).toHaveCount(0);
  await visitor.getByTestId("bulk-files").setInputFiles([["passport.pdf", "Passport"], ["visa.pdf", "Visa"], ["bank letter.pdf", "Other"]].map(([name, category]) => ({ name, mimeType: "application/pdf", buffer: pdfFor(category, category === "Visa" ? `${who.fullName} PASSPORT READER` : "") })));
  for (const category of ["Passport", "Visa", "Void Cheque"]) await expect.poll(() => sql(`select count(*) from hr.staff_documents d where d.profile_id = '${who.profileId}' and d.is_current and d.category = '${category}'`), { timeout: 60_000 }).toBe("1");
  await expect(visitor.getByTestId("bulk-item-passport")).toHaveAttribute("data-state", "done", { timeout: 60_000 });
  await shot(visitor, "staff-wizard-documents-uploaded");
  await expect(visitor.getByTestId("staff-next")).toBeEnabled({ timeout: 60_000 });
  await visitor.getByTestId("staff-next").click();

  // Check details: read from the passport (the lab reader answers a fixed passport), each with where it came from.
  await expect(visitor.getByTestId("staff-step-prefill")).toBeVisible();
  await expect(visitor.getByTestId("staff-date_of_birth")).toHaveValue("1985-02-03");
  await expect(visitor.getByTestId("staff-source-date_of_birth")).toContainText("From your passport");
  await expect(visitor.getByTestId("staff-passport_number")).toHaveValue("PA1234567");
  await expect(visitor.getByTestId("staff-nationality")).toHaveValue("New Zealand");
  await expect(visitor.getByTestId("staff-expiry-passport")).toHaveValue("2033-01-01");
  // The name they applied with is kept, without a warning (PASSPORT-FILL, 2026-12-09: the admin checks the documents).
  await expect(visitor.getByLabel(/^First name/)).toHaveValue(who.fullName.split(" ")[0]);
  await expect(visitor.getByTestId("staff-source-first_name")).toHaveCount(0);
  await shot(visitor, "staff-wizard-check-details");
  // STAFF-BANK-FROM-DOCUMENT (2026-12-22): the bank details come with the bank document; what could not be read is typed here, saved and shown back masked.
  await expect(visitor.getByTestId("staff-check-bank")).toContainText("We could not find a BSB and account number on your bank document. Type them here.");
  await visitor.getByTestId("staff-bank-accountName").fill(who.fullName);
  await visitor.getByTestId("staff-bank-bsb").fill("062000");
  await visitor.getByTestId("staff-bank-accountNumber").fill("12344321");
  await expect(visitor.getByTestId("staff-bank-name")).toContainText("Commonwealth Bank");
  await visitor.getByTestId("staff-bank-save").click();
  await expect(visitor.getByTestId("staff-bank-saved")).toContainText("•••• 4321");
  await expect(visitor.getByTestId("staff-bank-saved")).not.toContainText("12344321");
  await shot(visitor, "staff-wizard-bank");
  await visitor.getByTestId("staff-next").click();

  // Personal details: the address search (the student form's Geoscape lookup; the lab answers fixed addresses), then the emergency contact.
  await expect(visitor.getByTestId("staff-step-personal")).toBeVisible();
  await visitor.locator("#address-search").fill("12 Smith St Mel");
  await expect(visitor.locator("#address-search-results").getByRole("option").first()).toContainText("12 Smith St, Melbourne VIC 3000");
  await shot(visitor, "staff-wizard-address-search");
  await visitor.locator("#address-search-results").getByRole("option").first().click();
  await expect(visitor.getByTestId("staff-address_street")).toHaveValue("12 Smith St");
  await expect(visitor.getByTestId("staff-address_suburb")).toHaveValue("Melbourne");
  await expect(visitor.getByTestId("staff-address_state")).toHaveValue("VIC");
  await expect(visitor.getByTestId("staff-address_postcode")).toHaveValue("3000");
  await visitor.getByTestId("staff-address_street").fill(who.street);
  await visitor.getByTestId("staff-emergency_name").fill("Em Contact");
  await visitor.getByTestId("staff-emergency_relationship").selectOption("Brother");
  await visitor.locator("#staff-emergency_phone").fill("0422333444");
  await visitor.getByTestId("staff-next").click();

  // Tax: three answers (no tax file number is asked for; payroll takes the super).
  await expect(visitor.getByTestId("staff-step-tax")).toBeVisible();
  await visitor.getByTestId("staff-tax_residency-resident").click();
  await visitor.getByTestId("staff-tax_free_threshold-yes").click();
  await visitor.getByTestId("staff-study_loan-no").click();
  await shot(visitor, "staff-wizard-tax-super");
  await visitor.getByTestId("staff-next").click();

  // Review and submit.
  await expect(visitor.getByTestId("staff-step-review")).toBeVisible();
  await expect(visitor.getByTestId("staff-problems")).toContainText("All required fields are complete.");
  await expect(visitor.getByTestId("staff-review-tax")).toContainText("Australian resident for tax purposes");
  await expect(visitor.locator("body")).not.toContainText("12344321");
  expect(sql(`select address_street || '/' || address_state || '/' || emergency_phone_e164 from hr.staff_profiles where id = '${who.profileId}'`)).toBe(`${who.street}/VIC/+61422333444`);
  await shot(visitor, "staff-wizard-review");
  await visitor.getByTestId("staff-submit").click();
  await expect(visitor.getByTestId("staff-onboard-submitted")).toBeVisible();
  await waitForHrMail("hr.one@lab.example.test", /has uploaded documents/);

  // Review in the admin UI: the stepper follows each stage.
  await office.goto(`/admin/staff/employees/${who.profileId}`);
  await expectStatus(office, "Documents submitted");
  // STAFF-DOCS-NO-APPROVAL (2026-12-21): uploaded documents count at once; there is no Approve button.
  await expect(office.locator('[data-testid^="staff-doc-approve-"]')).toHaveCount(0);
  await shot(office, "admin-documents-submitted");
  await expect(office.getByTestId("staff-onboarding-progress")).toHaveAttribute("data-stage", "documents_approved");
  await expect(office.getByTestId("onboarding-step-documents_approved")).toHaveAttribute("data-state", "current");
  await expect(office.getByTestId("staff-action-send_offer")).toHaveCount(0);
  await shot(office, "admin-documents-approved");

  // Pay details: required before the offer, every field checked.
  await staffAction(office, "add_pay_details");
  await expect(office.getByTestId("pay-details-dialog")).toBeVisible();
  await pick(office, "pay-job-title", who.jobTitle ?? "Trainer"); await pick(office, "pay-department", "E2E Department");
  await choose(office.getByTestId("pay-employment-type"), "full_time");
  await office.getByTestId("pay-start-date").fill(inDays(21));
  await choose(office.getByTestId("pay-basis"), "hourly");
  await choose(office.getByTestId("pay-schedule"), { index: 1 });
  // Nothing can be saved until every field is right: an hourly rate of 85,000 or missing hours keep Save switched off.
  await office.getByTestId("pay-rate").fill("42.50");
  await expect(office.getByTestId("pay-details-save")).toBeDisabled();
  await office.getByTestId("pay-hours").fill("38");
  await expect(office.getByTestId("pay-details-save")).toBeEnabled();
  await office.getByTestId("pay-rate").fill("85000");
  await expect(office.getByTestId("pay-details-save")).toBeDisabled();
  await office.getByTestId("pay-rate").fill("42.50");
  await shot(office, "admin-pay-details-form");
  await office.getByTestId("pay-details-save").click();
  await expect(office.getByTestId("staff-onboarding-progress")).toHaveAttribute("data-stage", "pay_details");
  await staffTab(office, "offer");
  await expect(office.getByTestId("staff-pay-details")).toContainText("$42.50 an hour");
  await shot(office, "admin-pay-details-added");

  // Send offer letter (HR-CASUAL-LEAVE, 2026-12-30): Show the letter opens the PDF that will be sent, and Send offer emails it with the sign-in link.
  const made = office.waitForResponse(async (r) => r.url().includes("/staff-admin") && r.request().method() === "POST" && Boolean(((await r.json().catch(() => ({}))) as { pdfBase64?: string }).pdfBase64));
  await staffAction(office, "send_offer");
  // MULTI-TENANT: a server function that was stopped is told in plain words, and the step can be tried again
  let stopped = false; await office.route("**/functions/v1/staff-admin*", (route) => { if (stopped || route.request().method() !== "POST") return route.fallback(); stopped = true;
    return route.fulfill({ status: 546, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ code: "WORKER_RESOURCE_LIMIT", message: "stopped" }) }); });
  await office.getByTestId("offer-preview-next").click(); await expect(office.getByText("That didn't work just now.").first()).toBeVisible(); await expect(office.getByText("non-2xx")).toHaveCount(0);
  await office.getByTestId("offer-preview-next").click();
  const letter = String(((await (await made).json()) as { html?: string }).html ?? "");
  expect(letter).toContain("$42.50 per hour");
  expect(letter).toContain(who.jobTitle ?? "Trainer");
  expect(letter).not.toContain("{{");
  await expect(office.getByTestId("offer-pdf-preview")).toContainText(who.email);
  await shot(office, "admin-offer-confirm");
  await office.getByTestId("offer-send-confirm").click();
  await expectStatus(office, "Offer sent");
  await staffTab(office, "offer");
  await expect(office.getByTestId("staff-offer-template")).toContainText("Standard offer letter");
  await staffTab(office, "details");
  await expect(office.getByTestId("staff-login-state")).toContainText("password not chosen yet");
  await shot(office, "admin-offer-sent");
  const offerMail = await waitForHrMail(who.email, /offer letter from/i);
  expect(offerMail.text).toContain("/staff/welcome#t=");
  expect(offerMail.text).not.toMatch(/temporary password|password is|password:/i);
  const accountToken = linkToken(offerMail.text);
  expect(sql(`select count(*) from hr.staff_invites where profile_id = '${who.profileId}' and token_hash = '${accountToken}'`)).toBe("0");

  // The lab signs file links with its containers' own address: the browser's requests go to the lab's public one (hosted signs public links).
  await visitor.context().route("http://kong:8000/**", async (route) => {
    const res = await fetch(route.request().url().replace("http://kong:8000", E2E_API_URL));
    await route.fulfill({ status: res.status, contentType: res.headers.get("content-type") ?? "application/pdf", headers: { "access-control-allow-origin": "*" }, body: Buffer.from(await res.arrayBuffer()) });
  });
  // The person: choose a password through the one-time link, then read and sign the offer on their own page.
  await visitor.goto(`/staff/welcome#t=${accountToken}`);
  await expect(visitor.getByTestId("staff-set-password")).toContainText(who.email);
  expect(visitor.url()).not.toContain(accountToken);
  await visitor.getByTestId("set-password-new").fill("abc12");
  await visitor.getByTestId("set-password-confirm").fill("abc12");
  await visitor.getByTestId("set-password-save").click();
  await expect(visitor.getByTestId("staff-set-password")).toContainText("at least 6 characters"); // PASSWORD-MIN-SIX (2026-12-09)
  await visitor.getByTestId("set-password-new").fill(PASSWORD);
  await visitor.getByTestId("set-password-confirm").fill(PASSWORD);
  await shot(visitor, "person-set-password");
  await visitor.getByTestId("set-password-save").click();
  await expect(visitor).toHaveURL(/\/staff$/);
  await expect(visitor.getByTestId("staff-preactive")).toBeVisible();
  await expect(visitor.getByTestId("staff-preactive-document")).toHaveCount(3);
  await expect(visitor.getByTestId("staff-dashboard")).toHaveCount(0);
  await expect(visitor.getByTestId("my-hr-role")).toHaveCount(0);
  await expect(visitor.getByTestId("offer-open-pdf")).toHaveAttribute("target", "_blank");
  await shot(visitor, "person-own-offer-before-active");
  expect((await onboard({ action: "account_open", t: accountToken })).status).toBe(403); // the link works once
  // Accept opens the signature form (OFFER-ACCEPT-TOP, 2026-12-09); every page is initialled and the letter signed on its own yellow tags
  // (SIGN-LIKE-DOCUSIGN, 2026-12-22): the first tag asks for the name, initials and signature once.
  await visitor.getByTestId("offer-accept-continue").click();
  await expect(visitor.getByTestId("offer-sign-form")).toBeVisible();
  await expect(visitor.getByTestId("offer-contract-progress")).toContainText("left");
  const tags = visitor.locator('[data-testid^="offer-contract-initial-"], [data-testid="offer-contract-sign"]');
  await tags.first().click();
  await visitor.getByTestId("offer-contract-name").fill(who.fullName);
  await shot(visitor, "person-adopt-signature");
  await visitor.getByTestId("offer-contract-adopt-button").click();
  while (await tags.count()) await tags.first().click();
  await expect(visitor.getByTestId("offer-contract-progress")).toContainText("Every page is initialled");
  await expect(visitor.getByTestId("offer-contract-status")).toContainText(who.fullName);
  await visitor.getByTestId("offer-sign-form").getByRole("checkbox").check();
  await visitor.getByTestId("offer-accept").click();
  await expect(visitor.getByTestId("offer-status-line")).toContainText("You signed this offer");
  await expect(visitor.getByTestId("staff-home-status")).toContainText("Thank you for signing");
  await shot(visitor, "person-offer-signed");
  let signedMail: MockMail;
  try { signedMail = await waitForHrMail(who.email, /Your signed offer letter/); }
  catch (e) {
    // The lab's mock mail server can time out under load; the admin then sees the failure under Emails and retries it (the real path).
    const failed = sql(`select e.id from hr.staff_emails e where e.profile_id = '${who.profileId}' and e.kind = 'signed_offer' and e.state = 'failed' order by e.id desc limit 1`);
    if (!failed) throw e;
    await office.reload();
    await staffTab(office, "emails");
    await office.getByTestId(`staff-email-retry-${failed}`).click();
    signedMail = await waitForHrMail(who.email, /Your signed offer letter/);
  }
  expect(signedMail.attachments[0]?.ContentType).toBe("application/pdf");

  // Activation: the person already has their login, so they are a current employee at once.
  await office.reload();
  await expectStatus(office, "Offer signed");
  await staffTab(office, "details");
  await expect(office.getByTestId("staff-login-state")).toContainText("Password chosen");
  await shot(office, "admin-offer-signed");
  await employeeAction(office, "activate", async () => { await expect(office.getByTestId("staff-joining-date")).toHaveValue(inDays(21)); });
  await expectStatus(office, "Active");
  await expect(office.getByTestId("onboarding-step-active")).toHaveAttribute("data-state", "done");
  await office.getByTestId("payroll-cancel").click(); // PAYROLL-ONE-PLACE (2026-12-29): their Payroll form comes next; "Later" leaves it
  await staffTab(office, "emails");
  await expect(office.getByTestId("staff-timeline")).toContainText("Offer signed");
  await expect(office.getByTestId("staff-timeline")).toContainText("E2E Admin");
  await shot(office, "admin-active");
  expect(sql(`select joining_date::text from hr.employment where profile_id = '${who.profileId}'`)).toBe(inDays(21));
  expect(sql(`select status from hr.staff_profiles where id = '${who.profileId}'`)).toBe("active");
  await office.goto("/admin/staff/employees");
  await office.getByRole("tab", { name: /^Active/ }).click();
  await office.getByLabel("Search employees").fill(who.email);
  await expect(office.getByTestId("employees-table")).toContainText(who.email);

  // The person's page turns into My HR; a fresh sign-in lands there with the role, documents and the signed offer (and the job).
  await visitor.reload();
  await expect(visitor.getByTestId("staff-dashboard")).toBeVisible();
  await signOutEverywhere(visitor);
  await signInThroughTheForm(visitor, who.email);
  await expect(visitor).toHaveURL(/\/staff$/);
  // STAFF-PORTAL (2026-12-02): the Staff Portal home, then My profile and My documents from the menu.
  await expect(visitor.getByTestId("staff-dashboard")).toBeVisible();
  await visitor.getByRole("link", { name: "My profile", exact: true }).first().click();
  await expect(visitor.getByTestId("my-hr-role")).toContainText("Trainer");
  if (who.jobTitle) await expect(visitor.getByTestId("my-hr-employment")).toContainText(who.jobTitle);
  await visitor.getByRole("link", { name: "My documents", exact: true }).first().click();
  await expect(visitor.getByTestId("my-hr-document")).toHaveCount(3);
  await expect(visitor.getByRole("button", { name: "Open the signed offer" })).toBeVisible();
  await shot(visitor, "person-my-hr");
}

// A text of the first RTO in the words of the RTO the tests run for (its own name, prefix and address).
const said = new Map<string, string>();
export const words = (text: string): string => { if (!said.has(text)) {
  const own = sql(`select tenancy.words('${text.replace(/'/g, "''")}')`).trim(), short = sql("select tenancy.words('SLIT')").trim();
  said.set(text, short === "SLIT" ? own : own.replace(/\bSkyline\b/g, short)); // on a screen "Skyline" alone is the organisation too
 } return said.get(text)!; };
// A student's first page opens under the privacy notice: it is read first.
export async function readNotice(page: Page): Promise<void> {
  const notice = page.getByRole("button", { name: "I have read this notice" });
  await notice.waitFor({ timeout: 8_000 }).then(async () => { await notice.click(); await expect(page.getByTestId("privacy-notice")).toHaveCount(0, { timeout: 15_000 }); }, () => undefined);
}
