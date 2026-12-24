import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { choose, createAdmin, createAuthUser, createStudentLogin, person, signInAsAdmin, signInThroughTheForm, signOutEverywhere, sql } from "./support";

/**
 * STAFF-ATTENDANCE / SKYLINE-DESKTOP (owner 2026-12-24) in the browser, against the LOCAL lab only: the switches, a punch from the website, the phone and the
 * desktop app's own function, breaks, a location that is missing or outside, a correction, the Admin screen, screenshots and the app drawer.
 * SHOTS_DIR set: also saves pictures of the Admin screens (test people only).
 */
test.describe.configure({ mode: "serial" });
const OFFICE = { latitude: -37.8128, longitude: 144.9546, accuracy: 15 };
const FN = `${E2E_API_URL}/functions/v1`;
let admin: { email: string };
let worker: { id: string; email: string }; let manager: { id: string; email: string }; let other: { id: string; email: string };
const token = randomBytes(32).toString("base64url"), hash = createHash("sha256").update(token).digest("hex");

async function staff(first: string, last: string): Promise<{ id: string; email: string }> {
  const { email } = person("att"), auth = await createAuthUser(email), id = randomUUID();
  sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('${id}', '${auth}', '${first}', '${last}', '${email}', 'active'); insert into hr.employment(profile_id) values ('${id}') on conflict do nothing;`);
  return { id, email };
}
/** The lab signs file links with its inside address; the browser opens the same file at the lab's own address (hosted links need nothing). */
async function labLinks(page: Page): Promise<void> {
  await page.context().route(/^http:\/\/kong:8000\//, async (route) => { const u = new URL(route.request().url()); await route.fulfill({ response: await route.fetch({ url: E2E_API_URL + u.pathname + u.search }) }); });
}
async function enter(page: Page, email: string, to: string): Promise<void> {
  await page.goto("/login"); await signOutEverywhere(page);
  await signInThroughTheForm(page, email);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await page.goto(to);
}
const agent = async (body: Record<string, unknown>, t = token) => { const r = await fetch(FN + "/attendance-agent", { method: "POST", headers: { "content-type": "application/json", "x-device-token": t }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as Record<string, unknown> }; };
const picture = async (page: Page, name: string) => { const dir = process.env.SHOTS_DIR; if (!dir) return; mkdirSync(dir, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };

test.beforeAll(async () => {
  sql("set session_replication_role = replica; truncate hr.att_shot_views, hr.att_shots, hr.att_activity, hr.att_requests, hr.att_events, hr.att_devices, hr.att_days, hr.att_notice_acceptances, hr.att_people cascade; delete from hr.att_divisions where name <> 'Melbourne'; delete from hr.att_departments; delete from hr.att_releases; update hr.att_settings set attendance_on = false, agent_on = false, shots_on = false, download_on = false, shot_seconds = 300; update hr.staff_profiles set first_name = 'Zz', last_name = 'Earlier run' where last_name = 'Example' and email like '%@example.test';");
  admin = await createAdmin("att-admin");
  worker = await staff("Alex", "Example"); manager = await staff("Morgan", "Example"); other = await staff("Riley", "Example");
  sql(`update hr.employment set manager_id = '${manager.id}' where profile_id = '${worker.id}'`);
});

test("an Admin switches attendance on, adds a division and a department", async ({ page }) => {
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/settings/attendance");
  await expect(page.getByTestId("switch-agent_on").getByRole("switch")).toBeDisabled();
  for (const key of ["attendance_on", "agent_on", "shots_on", "download_on"]) { await page.getByTestId(`switch-${key}`).getByRole("switch").click(); await expect(page.getByTestId(`switch-${key}`).getByRole("switch")).toHaveAttribute("aria-checked", "true"); }
  await picture(page, "settings-switches");
  await page.getByRole("button", { name: "Divisions", exact: true }).click();
  await page.getByTestId("add-division").click();
  await page.getByTestId("division-name").fill("Sydney");
  await page.getByTestId("division-lat").fill("-33.8688"); await page.getByTestId("division-lng").fill("151.2093");
  await page.getByTestId("add-break").click();
  await page.getByTestId("break-row").last().getByRole("textbox").first().fill("Afternoon tea");
  await page.getByTestId("save-division").click();
  await expect(page.getByText("Afternoon tea 15 min")).toBeVisible();
  await picture(page, "settings-divisions");
  await page.getByRole("button", { name: "Departments", exact: true }).click();
  await page.getByTestId("add-department").click();
  await page.getByTestId("department-name").fill("Admissions");
  await page.getByTestId("save-department").click();
  await expect(page.getByRole("cell", { name: "Admissions" })).toBeVisible();
});

test("website: no location, outside, inside, breaks, and the same state on a phone", async ({ browser, baseURL }) => {
  const web = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } }), page = await web.newPage();
  await enter(page, worker.email, "/staff/attendance");
  await page.getByTestId("punch-in").click();
  await expect(page.getByTestId("location-reason")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await web.grantPermissions(["geolocation"]); await web.setGeolocation({ ...OFFICE, latitude: -37.9 });
  await page.getByTestId("punch-in").click();
  await expect(page.getByText(/from Melbourne/)).toBeVisible();
  const cancel = page.getByRole("button", { name: "Cancel", exact: true }); if (await cancel.isVisible()) await cancel.click();
  await web.setGeolocation(OFFICE);
  await page.waitForTimeout(500);
  await page.getByTestId("punch-in").click();
  await expect(page.getByTestId("punch-panel")).toHaveAttribute("data-state", "in");
  const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1" }), mobile = await phone.newPage();
  await enter(mobile, worker.email, "/staff/attendance");
  await mobile.getByTestId("break-tea").click();
  await expect(mobile.getByTestId("punch-panel")).toHaveAttribute("data-state", "break");
  await expect(page.getByTestId("punch-panel")).toHaveAttribute("data-state", "break", { timeout: 25_000 }); // by itself
  await expect(mobile.getByTestId("get-desktop-app")).toHaveCount(0);
  await page.getByTestId("break-end").click();
  await expect(page.getByTestId("punch-panel")).toHaveAttribute("data-state", "in");
  await expect(page.getByTestId("break-tea")).toBeDisabled();
  expect(sql(`select string_agg(source, ',' order by at) from hr.att_events where profile_id = '${worker.id}'`)).toBe("web,phone,web");
  await page.getByTestId("get-desktop-app").click();
  await expect(page.getByTestId("app-not-available")).toBeVisible();
  await expect(page.getByTestId("notice-text")).toContainText("5 minutes");
  await web.close(); await phone.close();
});

test("the desktop app's function: notice, link, recording, tray punches, screenshots, cancel", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  expect((await agent({ action: "sync" })).status).toBe(401);
  // the page inside the app sees only two commands; here they are played by a stand-in that holds the fingerprint
  const app = await browser.newContext({ baseURL }), page = await app.newPage();
  await page.addInitScript((h) => { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: (c: string) => Promise.resolve(c === "agent_status" ? { hash: h, device: "ZZ-PC", os: "Windows 11", version: "1.0.0", recording: false, linked: false } : null) }; }, hash);
  await enter(page, worker.email, "/staff/attendance");
  await expect(page.getByTestId("notice-accept")).toBeVisible();
  expect((await agent({ action: "sync" })).status).toBe(401); // not accepted: no agent
  await page.getByTestId("notice-accept").click();
  await expect.poll(async () => (await agent({ action: "sync", recording: true })).body.record, { timeout: 30_000 }).toBe(true);
  await expect(page.getByTestId("recording-sign")).toBeVisible({ timeout: 25_000 });
  // two screens of one moment (small drawn pictures)
  const jpeg = async (text: string) => Buffer.from(((await page.evaluate((t) => { const c = document.createElement("canvas"); c.width = 1280; c.height = 720; const x = c.getContext("2d")!; x.fillStyle = "#1f4e79"; x.fillRect(0, 0, 1280, 720); x.fillStyle = "#fff"; x.font = "64px sans-serif"; x.fillText(t, 80, 360); return c.toDataURL("image/jpeg", 0.45); }, text))).split(",")[1], "base64");
  const group = randomUUID();
  for (const screen of [1, 2]) {
    const body = await jpeg(`Test screen ${screen}`), r = await fetch(`${FN}/attendance-agent?group=${group}&screen=${screen}&width=1280&height=720&age=0`, { method: "POST", headers: { "content-type": "image/jpeg", "x-device-token": token }, body });
    expect(await r.json()).toMatchObject({ ok: true });
  }
  expect((await agent({ action: "punch", id: randomUUID(), kind: "break_start", breakKey: "lunch" })).body.state).toBe("break");
  expect((await agent({ action: "sync" })).body.record).toBe(false);
  await expect(page.getByTestId("punch-panel")).toHaveAttribute("data-state", "break", { timeout: 25_000 });
  expect((await agent({ action: "punch", id: randomUUID(), kind: "break_end" })).body.state).toBe("in");
  await app.close();
});

test("the Admin screen: rows, filters, the day drawer, screenshots, and each view logged", async ({ page }) => {
  await labLinks(page);
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/attendance");
  const row = page.getByTestId("att-row").filter({ hasText: "Alex Example" });
  await expect(row).toHaveAttribute("data-status", /in|idle/);
  await page.getByTestId("att-search").fill("Example");
  await expect(page.getByTestId("att-row")).toHaveCount(3);
  await picture(page, "attendance-today");
  await page.getByTestId("tile-in").click(); await expect(page.getByTestId("att-row")).toHaveCount(1); await page.getByTestId("tile-in").click();
  await row.click();
  await expect(page.getByTestId("timeline")).toBeVisible();
  await expect(page.getByTestId("shot-moment")).toHaveCount(1);
  await expect(page.getByTestId("shot-moment").locator("img")).toHaveCount(2);
  await picture(page, "attendance-person-day");
  await page.getByTestId("shot-moment").click();
  await expect(page.getByRole("dialog", { name: /Screenshot at/ }).locator("img")).toHaveCount(2);
  await picture(page, "attendance-screenshot");
  expect(Number(sql("select count(*) from hr.att_shot_views where viewer_name = 'E2E Admin'"))).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Escape");
  await page.getByTestId("attendance-person").getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByTestId("month-view").getByRole("row").nth(5)).toBeVisible();
  await picture(page, "attendance-person-month");
});

test("a correction: asked by the person, decided by their manager; another manager is refused", async ({ browser, baseURL }) => {
  const day = sql(`with d as (insert into hr.att_days(profile_id, work_date, division_id, rules) select '${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 2, id, hr.att_rules_for('${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 2) from hr.att_divisions where name = 'Melbourne' returning id, work_date), e as (insert into hr.att_events(profile_id, day_id, kind, at, source, place) select '${worker.id}', id, 'in', (work_date::text || ' 09:00')::timestamp at time zone 'Australia/Melbourne', 'web', 'inside' from d) select work_date from d`).split("\n")[0];
  const c1 = await browser.newContext({ baseURL }), mine = await c1.newPage();
  await enter(mine, worker.email, "/staff/attendance");
  await expect(mine.getByTestId("missing-out")).toBeVisible();
  await mine.getByRole("button", { name: "Week", exact: true }).click();
  const [, m, d] = day.split("-"); const label = new RegExp(`\\b${Number(d)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]}`);
  const cell = mine.getByTestId("week-view").getByRole("button", { name: label });
  await expect(mine.getByTestId("week-view").getByRole("row").nth(7)).toBeVisible();
  if (!(await cell.count())) await mine.getByRole("button", { name: "Earlier" }).click();
  await cell.click();
  await mine.getByTestId("ask-correction").click();
  await mine.getByTestId("correction-add-time").fill("17:00");
  await mine.getByTestId("correction-reason").fill("I forgot to punch out");
  await mine.getByTestId("correction-send").click();
  await expect(mine.getByTestId("att-request")).toHaveAttribute("data-status", "pending");
  await c1.close();
  const c2 = await browser.newContext({ baseURL }), boss = await c2.newPage();
  await enter(boss, manager.email, "/staff/team/attendance");
  await expect(boss.getByTestId("att-row")).toHaveCount(1); // the team only
  await boss.getByTestId("open-requests").click();
  await boss.getByTestId("request-approve").click();
  await expect(boss.getByText("Nothing is waiting.")).toBeVisible();
  await c2.close();
  expect(sql(`select hr.att_day_json(id)->>'netMinutes' from hr.att_days where profile_id = '${worker.id}' and work_date = '${day}'`)).toBe("480");
  const c3 = await browser.newContext({ baseURL }), someone = await c3.newPage();
  await enter(someone, other.email, "/staff/team/attendance");
  await expect(someone.getByText("Only an Admin or a manager can open this.")).toBeVisible();
  await c3.close();
});

test("an installer: uploaded by an Admin, downloaded by staff, never seen by a student; a cancelled computer", async ({ browser, baseURL }) => {
  const c = await browser.newContext({ baseURL }), page = await c.newPage();
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/settings/attendance");
  await page.getByRole("button", { name: "Desktop app", exact: true }).click();
  await page.getByTestId("upload-version").click();
  await page.getByTestId("upload-file").setInputFiles({ name: "Skyline_1.0.0_setup.exe", mimeType: "application/octet-stream", buffer: Buffer.concat([Buffer.from("MZ"), randomBytes(200_000)]) });
  await page.getByTestId("upload-send").click();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await picture(page, "settings-desktop-app");
  await page.getByTestId("cancel-device").click();
  await expect(page.getByText(/Cancelled: Cancelled by an Admin/)).toBeVisible();
  expect((await agent({ action: "sync" })).body.error).toBe("cancelled");
  await c.close();
  const c2 = await browser.newContext({ baseURL }), mine = await c2.newPage();
  await labLinks(mine);
  await enter(mine, other.email, "/staff");
  await mine.getByTestId("get-desktop-app").click();
  const download = mine.waitForEvent("download"); await mine.getByTestId("download-app").click();
  expect((await download).suggestedFilename()).toBe("Skyline_1.0.0_setup.exe");
  await c2.close();
  const student = await createStudentLogin("att-student"), c3 = await browser.newContext({ baseURL }), theirs = await c3.newPage();
  await signInThroughTheForm(theirs, student.email); await theirs.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await theirs.waitForLoadState("networkidle"); await expect(theirs.getByTestId("get-desktop-app")).toHaveCount(0);
  await c3.close();
});
