import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { PASSWORD, choose, createAdmin, createAuthUser, createStudentLogin, person, signInAsAdmin, signInThroughTheForm, signOutEverywhere, rtoOf, sql, staffAction } from "./support";

/**
 * STAFF-ATTENDANCE / SKYLINE-DESKTOP (owner 2026-12-24) in the browser, against the LOCAL lab only: the switches, a punch from the website, the phone and the
 * desktop app's own function, breaks, a location that is missing or outside, a correction, the Admin screen, screenshots and the app drawer.
 * SHOTS_DIR set: also saves pictures of the Admin screens (test people only).
 */
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one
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
/** The columns kept out of the default table (HR-PORTAL-TIDY). */
const addColumns = async (page: Page, ...names: string[]) => { await page.getByTestId("att-columns").click(); for (const n of names) await page.getByRole("checkbox", { name: n, exact: true }).check(); await page.keyboard.press("Escape"); };
const picture = async (page: Page, name: string) => { const dir = process.env.SHOTS_DIR; if (!dir) return; mkdirSync(dir, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };

test.beforeAll(async () => {
  sql(`set session_replication_role = replica; truncate hr.att_shot_views, hr.att_shots, hr.att_activity, hr.att_requests, hr.att_events, hr.att_devices, hr.att_days, hr.att_notice_acceptances, hr.att_people cascade; delete from hr.att_divisions where name <> 'Melbourne'; delete from hr.att_departments; delete from hr.att_releases; update hr.att_settings set attendance_on = false, agent_on = false, shots_on = false, download_on = false, shot_seconds = 300, ask_notice = false where tenant_id = '${rtoOf()}'; select hr.att_notice_sync(); update hr.staff_profiles set first_name = 'Zz', last_name = 'Earlier run' where last_name = 'Example' and email like '%@example.test';`);
  admin = await createAdmin("att-admin");
  worker = await staff("Alex", "Example"); manager = await staff("Morgan", "Example"); other = await staff("Riley", "Example");
  sql(`update hr.employment set manager_id = '${manager.id}' where profile_id = '${worker.id}'`);
});

test("ONE-PUNCH: while attendance is off the old punch card works as before", async ({ browser, baseURL }) => {
  const c = await browser.newContext({ baseURL }), page = await c.newPage();
  await enter(page, manager.email, "/staff/timesheet");
  await expect(page.getByRole("link", { name: "Punch in / out", exact: true })).toBeVisible(); await expect(page.getByRole("link", { name: "Attendance", exact: true })).toHaveCount(0);
  await page.getByTestId("punch-punch_in").click(); await expect(page.getByTestId("punch-state")).toHaveText("Working");
  await page.getByTestId("punch-punch_out").click(); await expect(page.getByTestId("punch-state")).toHaveText("Off the clock");
  await page.goto("/staff"); await expect(page.getByTestId("punch-state")).toBeVisible(); await expect(page.getByTestId("punch-panel")).toHaveCount(0); await c.close();
  expect(sql(`select string_agg(kind, ',' order by at) from hr.time_events where profile_id = '${manager.id}'`)).toBe("punch_in,punch_out"); expect(sql(`select count(*) from hr.att_events where profile_id = '${manager.id}'`)).toBe("0");
});

test("an Admin switches attendance on, adds a division and a department", async ({ page }) => {
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/settings/attendance");
  await expect(page.getByTestId("switch-agent_on").getByRole("switch")).toBeDisabled();
  await expect(page.getByTestId("needs-shots_on")).toHaveText("Switch on Attendance, then Desktop agent first.");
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
  await expect(page.getByTestId("punch-where")).toHaveText("Melbourne office");
  await page.getByTestId("punch-in").click();
  await expect(page.getByTestId("punch-panel")).toHaveAttribute("data-state", "in");
  await expect(page.getByTestId("last-punch")).toHaveText(/^Punched in .+ at Melbourne office \(\d+ m away\)$/);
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
  // ONE-PUNCH: the same presses are in the pay punches, at the same times, and nothing about recording is on the person's screen
  expect(sql(`select string_agg(t.kind || '/' || t.source, ',' order by t.at) || ' ' || bool_and(t.at = e.at) from hr.time_events t join hr.att_time_links l on l.time_event_id = t.id join hr.att_events e on e.id = l.att_event_id where t.profile_id = '${worker.id}'`)).toBe("punch_in/web,break_start/mobile,break_end/web true");
  await expect(page.getByTestId("my-breaks")).toContainText("Tea");
  for (const text of [/activity/i, /idle/i, /screenshot/i, /recording/i, /not running/i, /what is recorded/i]) await expect(page.getByRole("main").getByText(text)).toHaveCount(0);
  const wide = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); expect(wide, "no sideways scrolling at 390").toBeLessThanOrEqual(0); await picture(mobile, "one-punch-phone");
  await picture(page, "one-punch-attendance");
  await expect(page.getByRole("link", { name: "Attendance", exact: true })).toHaveCount(1);
  for (const name of ["Punch in / out", "Pay timesheet", "My attendance"]) await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "My hours", exact: true }).click(); await expect(page.getByTestId("my-hours")).toBeVisible(); await expect(page.getByTestId("my-hours").getByRole("button", { name: /punch/i })).toHaveCount(0); await picture(page, "one-punch-my-hours");
  await page.getByRole("button", { name: "Week", exact: true }).click(); await expect(page.getByTestId("week-view").getByRole("columnheader", { name: "Location" })).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId("week-view").getByRole("columnheader", { name: /active|activity/i })).toHaveCount(0);
  await page.goto("/staff/timesheet"); await expect(page).toHaveURL(/\/staff\/attendance$/); await expect(page.getByTestId("punch-panel")).toBeVisible();
  await page.goto("/staff"); await expect(page.getByTestId("punch-panel")).toBeVisible(); await expect(page.getByTestId("punch-state")).toHaveCount(0); await picture(page, "one-punch-staff-home");
  await page.getByTestId("get-desktop-app").click();
  await expect(page.getByTestId("app-not-available")).toBeVisible();
  await expect(page.getByTestId("notice-text")).toHaveCount(0); // NOTICE-ON-PAPER: the full notice is on paper
  await web.close(); await phone.close();
});

test("DESKTOP-LINK-FIX: an app that refuses or does not answer is shown with the reason and Try again; a browser shows nothing", async ({ browser, baseURL }) => {
  const app = await browser.newContext({ baseURL }), page = await app.newPage();
  await page.addInitScript((h) => { const w = window as unknown as Record<string, unknown>; w.told = []; w.__TAURI_INTERNALS__ = { invoke: (c: string, a?: { problem?: string }) => {
    if (c !== "agent_status") return Promise.resolve(null);
    if (!w.works) return Promise.reject("agent_status not allowed on this address");
    (w.told as string[]).push(a?.problem ?? ""); return Promise.resolve({ hash: h, device: "ZZ-PC", os: "Windows 11", version: "1.0.1", recording: false, linked: false }); } }; }, "f".repeat(64));
  await enter(page, worker.email, "/staff/attendance");
  const bar = page.getByTestId("desktop-problem");
  await expect(bar).toContainText("The desktop app could not start recording", { timeout: 30_000 }); await expect(bar).toContainText("The app and this page cannot reach each other."); await picture(page, "desktop-problem");
  await page.getByTestId("desktop-retry").click(); await expect(bar).toBeVisible();
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).works = true; });
  // the app also asks again by itself, so the bar can be gone before the press
  await page.getByTestId("desktop-retry").click({ timeout: 5000 }).catch(() => undefined); await expect(bar).toHaveCount(0, { timeout: 15_000 }); await expect(page.getByTestId("notice-accept")).toHaveCount(0);
  // the tray is told the reason, then that it is gone
  const told = await page.evaluate(() => (window as unknown as { told: string[] }).told); expect(told[0]).toContain("cannot reach each other"); expect(told.length).toBeGreaterThan(1); expect(told.slice(1).every((x) => x === ""), told.join(" | ")).toBe(true);
  await app.close();
  const web = await browser.newContext({ baseURL }), plain = await web.newPage(); await enter(plain, worker.email, "/staff/attendance");
  await expect(plain.getByTestId("punch-panel")).toBeVisible(); await plain.waitForTimeout(2000);
  await expect(plain.getByTestId("desktop-problem")).toHaveCount(0); await expect(plain.getByTestId("desktop-setup-bar")).toHaveCount(0); await web.close();
});

test("the desktop app's function: notice, link, recording, tray punches, screenshots, cancel", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  expect((await agent({ action: "sync" })).status).toBe(401);
  // the page inside the app sees only two commands; here they are played by a stand-in that holds the fingerprint
  const app = await browser.newContext({ baseURL }), page = await app.newPage();
  await page.addInitScript((h) => { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: (c: string) => Promise.resolve(c === "agent_status" ? { hash: h, device: "ZZ-PC", os: "Windows 11", version: "1.0.0", recording: false, linked: false } : null) }; }, hash);
  await enter(page, worker.email, "/staff/attendance");
  // ONE-CONSENT: nothing is asked; the computer is linked and monitoring starts
  await expect.poll(async () => (await agent({ action: "sync", recording: true })).body.record, { timeout: 30_000 }).toBe(true);
  await expect(page.getByTestId("notice-accept")).toHaveCount(0); await expect(page.getByRole("dialog")).toHaveCount(0); await expect(page.getByTestId("recording-sign")).toHaveCount(0); // the sign is in the tray
  const second = await app.newPage(); await second.goto("/staff/profile"); await expect(second.getByTestId("monitoring-disclosure")).toContainText("consent was recorded at onboarding"); await second.close();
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
  expect(sql(`select count(*) from hr.att_events e where e.profile_id = '${worker.id}' and not exists (select 1 from hr.att_time_links l where l.att_event_id = e.id)`)).toBe("0"); // the tray's presses are in pay too
  // the person gets no screenshot by a direct call either
  const direct = await page.evaluate(async ({ fn, id }) => { const k = Object.keys(localStorage).find((x) => x.startsWith("sb-") && x.endsWith("-auth-token"))!, t = (JSON.parse(localStorage.getItem(k)!) as { access_token: string }).access_token; const r = await fetch(`${fn}/attendance-files`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify({ action: "open", ids: [id] }) }); return { status: r.status, body: await r.text() }; }, { fn: FN, id: sql(`select id from hr.att_shots where profile_id = '${worker.id}' limit 1`) });
  expect(direct.status).toBe(403); expect(direct.body).toContain("Ask HR for a copy");
  await app.close();
});

test("ONE-CONSENT: the app links and may record at once without asking, nobody is marked as accepted, and My profile says what is monitored", async ({ browser, baseURL }) => {
  const quiet = await staff("Quinn", "Example"), t = randomBytes(32).toString("base64url"), h = createHash("sha256").update(t).digest("hex");
  const app = await browser.newContext({ baseURL }), p = await app.newPage();
  await p.addInitScript((x) => { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: (c: string) => Promise.resolve(c === "agent_status" ? { hash: x, device: "ZZ-PC", os: "Windows 11", version: "1.0.2", recording: false, linked: true } : null) }; }, h);
  await enter(p, quiet.email, "/staff/profile");
  await expect.poll(async () => (await agent({ action: "sync" }, t)).body.agent, { timeout: 30_000 }).toBe(true);
  await expect(p.getByTestId("notice-accept")).toHaveCount(0); await expect(p.getByTestId("desktop-setup-bar")).toHaveCount(0); await expect(p.getByTestId("desktop-problem")).toHaveCount(0);
  await expect(p.getByTestId("monitoring-disclosure")).toContainText("occasional screenshots"); await expect(p.getByTestId("monitoring-disclosure").getByRole("button")).toHaveCount(0); await p.getByTestId("monitoring-disclosure").scrollIntoViewIfNeeded(); await picture(p, "one-consent-profile");
  expect(sql(`select count(*) from hr.att_notice_acceptances where profile_id = '${quiet.id}'`)).toBe("0");
  await app.close(); sql(`set session_replication_role = replica; update hr.staff_profiles set first_name = 'Zz', last_name = 'Earlier run' where id = '${quiet.id}'; delete from hr.att_devices where profile_id = '${quiet.id}'`); // the later tests count the people called Example and the computers
});

test("ONE-PUNCH: an old punch still open is shown to the person and to HR, asked for and approved; outside waits for the manager; anywhere", async ({ browser, baseURL }) => {
  sql(`set session_replication_role = replica; insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${other.id}', 'punch_in', now() - interval '26 hours', 'web', '${other.id}'); update hr.employment set manager_id = '${manager.id}' where profile_id = '${other.id}'; insert into hr.att_people(profile_id, starts_on, division_id, anywhere) select '${manager.id}', current_date - 2, id, true from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne'; update hr.att_rules set rules = rules || '{"outside":"flag"}' where scope = 'division' and scope_id = (select id from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne')`);
  const c = await browser.newContext({ baseURL, permissions: ["geolocation"], geolocation: { ...OFFICE, latitude: -37.82 } }), page = await c.newPage();
  await enter(page, other.email, "/staff/attendance");
  await expect(page.getByTestId("old-punch")).toContainText("Old punch still open");
  await page.getByTestId("punch-in").click();
  await expect(page.getByTestId("last-punch")).toContainText(/outside the office \(\d+ m away\): waiting for your manager/); await picture(page, "one-punch-old-open-and-outside");
  await page.getByTestId("old-punch-correct").click();
  await page.getByTestId("old-punch-time").fill(sql(`select to_char((now() - interval '20 hours') at time zone 'Australia/Melbourne', 'YYYY-MM-DD"T"HH24:MI')`));
  await page.getByTestId("old-punch-reason").fill("I forgot to punch out"); await page.getByTestId("old-punch-send").click();
  await expect(page.getByTestId("old-punch")).toContainText("waiting for your manager"); await c.close();
  const b = await browser.newContext({ baseURL }), boss = await b.newPage(); await enter(boss, manager.email, "/staff/attendance");
  await expect(boss.getByTestId("punch-where")).toHaveText("Works from anywhere");
  await boss.goto("/staff/team/attendance"); await addColumns(boss, "Location"); const row = boss.getByTestId("att-row").filter({ hasText: "Riley Example" });
  await expect(row).toContainText("Old punch still open"); await expect(row.getByTestId("att-place")).toContainText("Outside"); await expect(row.getByTestId("att-place")).toContainText("Waiting");
  await boss.getByTestId("open-requests").click(); const asked = boss.getByTestId("att-request").filter({ hasText: "Old punch" }); await asked.getByTestId("request-approve").click(); await expect(asked).toHaveCount(0);
  await boss.getByTestId("request-approve").click(); await expect(boss.getByText("Nothing is waiting.")).toBeVisible(); await b.close();
  expect(sql(`select round(sum(worked_minutes) / 60.0) from hr.shifts('${other.id}', current_date - 3, current_date + 1) where not is_open`)).toBe("6");
  // the later tests start as before
  sql(`set session_replication_role = replica; delete from hr.att_time_links l using hr.att_events e where e.id = l.att_event_id and e.profile_id = '${other.id}'; delete from hr.time_events where profile_id = '${other.id}'; delete from hr.att_requests where profile_id = '${other.id}'; delete from hr.att_events where profile_id = '${other.id}'; delete from hr.att_days where profile_id = '${other.id}'; update hr.employment set manager_id = null where profile_id = '${other.id}'; update hr.att_rules set rules = rules || '{"outside":"block"}' where scope = 'division' and scope_id = (select id from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne')`);
});

test("the Admin screen: rows, filters, the day drawer, screenshots, and each view logged", async ({ page }) => {
  await labLinks(page);
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/attendance");
  const row = page.getByTestId("att-row").filter({ hasText: "Alex Example" });
  await expect(row).toHaveAttribute("data-status", /in|idle/);
  await page.getByTestId("att-search").fill("Example");
  await expect(page.getByTestId("att-row")).toHaveCount(3);
  await expect(page.getByTestId("att-table").getByRole("columnheader", { name: "Location" })).toHaveCount(0); await addColumns(page, "Location");
  await expect(row.getByTestId("att-place")).toContainText("Melbourne"); await expect(page.getByTestId("att-table").getByRole("columnheader", { name: "Location" })).toBeVisible();
  await picture(page, "attendance-today");
  await page.getByTestId("tile-present").click(); await expect(page.getByTestId("att-row")).toHaveCount(1); await page.getByTestId("tile-present").click();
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
  // ONE-PUNCH: an Admin exports the person's own records; it is logged
  await page.getByTestId("export-records").click(); const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-run").click()]); expect(file.suggestedFilename()).toMatch(/^Alex-Example-.*\.zip$/); await expect(page.getByTestId("export-done")).toContainText("2 screenshots saved");
  expect(sql(`select count(*) from hr.att_log where action = 'data_exported' and profile_id = '${worker.id}'`)).toBe("1"); await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByTestId("attendance-person").getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByTestId("month-view").getByRole("row").nth(5)).toBeVisible();
  await picture(page, "attendance-person-month");
});

test("a correction: asked by the person, decided by their manager; another manager is refused", async ({ browser, baseURL }) => {
  const day = sql(`with d as (insert into hr.att_days(profile_id, work_date, division_id, rules) select '${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 2, id, hr.att_rules_for('${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 2) from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne' returning id, work_date), e as (insert into hr.att_events(profile_id, day_id, kind, at, source, place) select '${worker.id}', id, 'in', (work_date::text || ' 09:00')::timestamp at time zone 'Australia/Melbourne', 'web', 'inside' from d) select work_date from d`).split("\n")[0];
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
  await expect(mine.getByTestId("my-requests").getByTestId("att-request").first()).toHaveAttribute("data-status", "pending");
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

test("ATTENDANCE-APPROVALS: each reason form says what is missing, on a computer and on a phone with the keyboard open", async ({ browser, baseURL }) => {
  const day = sql(`set session_replication_role = replica; insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${other.id}', 'punch_in', now() - interval '26 hours', 'web', '${other.id}'); with d as (insert into hr.att_days(profile_id, work_date, division_id, rules) select '${other.id}', (now() at time zone 'Australia/Melbourne')::date - 3, id, hr.att_rules_for('${other.id}', (now() at time zone 'Australia/Melbourne')::date - 3) from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne' returning id, work_date), e as (insert into hr.att_events(day_id, profile_id, kind, at, source, place) select id, '${other.id}', 'in', (work_date + time '09:00') at time zone 'Australia/Melbourne', 'web', 'inside' from d) select to_char(work_date, 'YYYY-MM-DD') from d`).split("\n").find((x) => /^\d{4}-/.test(x))!;
  for (const phone of [false, true]) {
    const c = await browser.newContext({ baseURL, viewport: phone ? { width: 390, height: 780 } : { width: 1280, height: 800 } }), page = await c.newPage();
    /** 0, spaces, 4 and 5 characters; the button is on the screen all the time. */
    const check = async (reason: string, send: string) => {
      const box = page.getByTestId(reason), button = page.getByTestId(send), drawer = page.getByRole("dialog").last();
      await expect(drawer.getByText("Reason (at least 5 characters)")).toBeVisible(); await expect(button).toBeDisabled(); await expect(drawer.getByTestId("still-missing")).toContainText("a reason of at least 5 characters");
      for (const [text, count] of [["        ", "0 of 5"], ["abcd", "4 of 5"]]) { await box.fill(text); await expect(drawer.getByTestId("reason-count")).toContainText(count); await expect(button).toBeDisabled(); }
      if (phone) { // the keyboard covers the bottom 320 px
        await page.evaluate(() => { Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => window.innerHeight - 320 }); window.visualViewport!.dispatchEvent(new Event("resize")); });
        await expect(box).toBeInViewport({ ratio: 1 });
        await expect.poll(async () => { const b = await button.boundingBox(); return b ? b.y + b.height <= 780 - 320 && b.x >= 0 && b.x + b.width <= 390 : false; }).toBe(true);
        await picture(page, `reason-${reason}-390-keyboard`);
        await page.evaluate(() => { delete (window.visualViewport as unknown as { height?: number }).height; window.visualViewport!.dispatchEvent(new Event("resize")); });
      } else await picture(page, `reason-${reason}`);
      await expect(button).toBeInViewport({ ratio: 1 });
      await box.fill("abcde"); await expect(drawer.getByTestId("reason-count")).toContainText("Long enough");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    };
    await enter(page, other.email, "/staff/attendance");
    await page.getByTestId("old-punch-correct").click(); await check("old-punch-reason", "old-punch-send");
    await page.getByTestId("old-punch-time").fill(""); await expect(page.getByTestId("still-missing")).toHaveText("Still needed: the punch out time");
    await page.getByTestId("old-punch-time").fill(sql(`select to_char((now() - interval '20 hours') at time zone 'Australia/Melbourne', 'YYYY-MM-DD"T"HH24:MI')`)); await expect(page.getByTestId("old-punch-send")).toBeEnabled();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByTestId("punch-in").click(); await expect(page.getByTestId("location-reason")).toBeVisible({ timeout: 30_000 }); await check("location-reason", "location-send"); await expect(page.getByTestId("location-send")).toBeEnabled();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const [, m, d] = day.split("-"); const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
    const cell = page.getByRole("button", { name: new RegExp(`\\b${Number(d)} ${month}`) }).first();
    await page.waitForTimeout(800); if (!(await cell.count())) await page.getByRole("button", { name: "Earlier" }).click();
    await cell.click(); await page.getByTestId("ask-correction").click(); await check("correction-reason", "correction-send");
    await expect(page.getByTestId("still-missing").last()).toHaveText("Still needed: a changed or added time");
    await page.getByTestId("correction-add-time").fill("17:00"); await expect(page.getByTestId("correction-send")).toBeEnabled();
    if (phone) { await page.getByTestId("correction-send").click(); await expect(page.getByTestId("att-request").first()).toHaveAttribute("data-status", "pending"); }
    await c.close();
  }
});

test("ATTENDANCE-APPROVALS: the Overview card, its drawer, the badge, an own request, a manager's team, and the person sees the result", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const bossAuth = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`), own = randomUUID(), leaveId = randomUUID(), outId = randomUUID();
  // Riley also asks for a location; Alex (Morgan's team) for leave; the Admin for their own leave
  sql(`set session_replication_role = replica; delete from hr.leave_requests where note = 'A family trip'; update hr.att_requests set created_at = now() - interval '3 days' where profile_id = '${other.id}' and status = 'pending';
    with d as (insert into hr.att_days(profile_id, work_date, division_id, rules) select '${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 5, id, hr.att_rules_for('${worker.id}', (now() at time zone 'Australia/Melbourne')::date - 5) from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne' returning id, work_date), e as (insert into hr.att_events(day_id, profile_id, kind, at, source, place) select id, '${worker.id}', 'in', (work_date + time '09:00') at time zone 'Australia/Melbourne', 'web', 'inside' from d)
      insert into hr.att_requests(id, profile_id, kind, work_date, reason, changes, created_at) select '${outId}', '${worker.id}', 'correction', work_date, 'Forgot to punch out', jsonb_build_array(jsonb_build_object('action', 'add', 'kind', 'out', 'at', (work_date + time '16:15') at time zone 'Australia/Melbourne')), now() - interval '1 day' from d;
    insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status) values ('${own}', '${bossAuth}', 'Robin', 'Example', '${admin.email}', 'active');
    insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, note, status, created_at, created_by) select x.id::uuid, x.p::uuid, t.id, current_date + 30, current_date + 31, 'days', 2, 15.2, 'A family trip', 'pending', now() - x.w::interval, '${bossAuth}' from (values ('${leaveId}', '${worker.id}', '26 hours'), ('${randomUUID()}', '${own}', '1 hour')) x(id, p, w), (select id from hr.leave_types where tenant_id = '${rtoOf()}' and not requires_balance order by code limit 1) t`);
  const a = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } }), page = await a.newPage();
  await signInAsAdmin(page, admin.email); await page.goto("/admin");
  const card = page.getByTestId("approvals-card"), drawer = page.getByTestId("approvals-drawer");
  await expect(card.getByTestId("approvals-att_correction").getByTestId("approvals-count")).toHaveText("2"); await expect(card.getByTestId("approvals-leave").getByTestId("approvals-count")).toHaveText("2");
  await expect(card.getByTestId("approvals-att_correction")).toContainText("oldest waiting 3 days"); await card.scrollIntoViewIfNeeded(); await picture(page, "approvals-card");
  // every count is the length of its list
  const lines = card.locator("button[data-testid^='approvals-']");
  for (let i = 0; i < await lines.count(); i++) { const n = Number(await lines.nth(i).getByTestId("approvals-count").innerText()); await lines.nth(i).click(); await expect(drawer.getByTestId("approval-item")).toHaveCount(n); expect(new URL(page.url()).pathname).toBe("/admin"); await page.goBack(); await expect(drawer).toHaveCount(0); }
  await card.getByTestId("approvals-leave").click();
  const items = drawer.getByTestId("approval-item"); await expect(items.first()).toContainText("Alex Example"); await expect(items.first()).toContainText("A family trip");
  await expect(items.last()).toContainText("Another Admin must decide."); await expect(items.last().getByTestId("request-approve")).toHaveCount(0);
  await items.first().getByTestId("request-approve").click(); await expect(drawer.getByTestId("approvals-done")).toHaveText("Alex Example: approved."); await expect(items).toHaveCount(1);
  await page.goBack(); await expect(card.getByTestId("approvals-leave").getByTestId("approvals-count")).toHaveText("1");
  await card.getByTestId("approvals-att_correction").click(); await expect(items.first()).toContainText("Riley Example"); await expect(items.first().getByTestId("approval-waited")).toHaveText("waiting 3 days"); await expect(items.first().getByTestId("approval-waited")).toHaveClass(/text-red-700/);
  await picture(page, "approvals-drawer");
  await items.first().getByTestId("request-refuse").click(); await expect(items.first().getByTestId("refuse-send")).toBeDisabled(); await items.first().getByTestId("refuse-reason").fill("abcd"); await expect(items.first().getByTestId("refuse-send")).toBeDisabled();
  await items.first().getByTestId("refuse-reason").fill("The times do not match"); await picture(page, "approvals-refuse"); await items.first().getByTestId("refuse-send").click(); await expect(drawer.getByTestId("approvals-done")).toHaveText("Riley Example: refused."); await expect(items).toHaveCount(1);
  // the badge on HR, Attendance is the same count, without a new load of the page
  await page.goBack(); await page.getByRole("button", { name: "HR", exact: true }).click(); await expect(page.locator("a[href='/admin/staff/attendance'] .admin-nav-badge")).toHaveText("1"); await picture(page, "approvals-badge"); await card.getByTestId("approvals-att_correction").click();
  await page.setViewportSize({ width: 390, height: 780 }); await expect(items.first().getByTestId("request-approve")).toBeInViewport({ ratio: 1 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); await picture(page, "approvals-drawer-390"); await a.close();
  // the manager: their own team only, on the Staff Portal
  const b = await browser.newContext({ baseURL }), boss = await b.newPage(); await enter(boss, manager.email, "/staff");
  await expect(boss.getByTestId("approvals-total")).toHaveText("1 in all"); await boss.getByTestId("approvals-att_correction").click(); await expect(boss.getByTestId("approval-item")).toContainText("Alex Example"); await picture(boss, "approvals-manager");
  await boss.getByTestId("request-approve").click(); await expect(boss.getByTestId("approvals-none")).toHaveText("No approvals waiting"); await b.close();
  // the approved time counts at once, in Attendance and in My hours
  const w = await browser.newContext({ baseURL }), done = await w.newPage(); await enter(done, worker.email, "/staff/attendance"); await expect(done.getByTestId("my-requests").filter({ hasText: "Forgot to punch out" })).toContainText(/Approved.*Morgan Example/s);
  expect(sql(`select hr.att_day_json(id)->>'netMinutes' from hr.att_days where profile_id = '${worker.id}' and work_date = (now() at time zone 'Australia/Melbourne')::date - 5`)).toBe("435");
  await done.goto("/staff/timesheet"); await expect(done.getByText(/4:15 pm/i).first()).toBeVisible(); await w.close();
  // the person: the result, by whom and why, on Attendance and in notifications
  const c = await browser.newContext({ baseURL }), mine = await c.newPage(); await enter(mine, other.email, "/staff/attendance");
  await expect(mine.getByTestId("my-requests")).toContainText("The times do not match"); await expect(mine.getByTestId("my-requests")).toContainText(/Refused/i);
  await mine.goto("/staff/assessments?tab=notifications"); await expect(mine.getByText("Your attendance correction was refused")).toBeVisible(); await expect(mine.getByText(/Reason: The times do not match/)).toBeVisible(); await picture(mine, "approvals-notification"); await c.close();
  expect(sql(`select count(*) from public.notification_deliveries where recipient_email in ('${other.email}', '${worker.email}') and created_at > now() - interval '5 minutes'`)).toBe("0");
  sql(`set session_replication_role = replica; delete from hr.leave_requests where profile_id in ('${own}', '${worker.id}'); delete from hr.staff_profiles where id = '${own}'; delete from hr.att_requests where profile_id = '${other.id}' or id = '${outId}'; delete from hr.att_events where profile_id = '${other.id}' or (profile_id = '${worker.id}' and day_id in (select id from hr.att_days where profile_id = '${worker.id}' and work_date = (now() at time zone 'Australia/Melbourne')::date - 5)); delete from hr.att_days where profile_id = '${other.id}' or (profile_id = '${worker.id}' and work_date = (now() at time zone 'Australia/Melbourne')::date - 5); delete from hr.time_events where profile_id = '${other.id}' or (profile_id = '${worker.id}' and (at at time zone 'Australia/Melbourne')::date = (now() at time zone 'Australia/Melbourne')::date - 5); delete from hr.att_time_links l where not exists (select 1 from hr.time_events t where t.id = l.time_event_id)`);
});

test("ATTENDANCE-APPROVALS: the other HR forms use the same reason box, on a computer and at 390 px", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const lid = randomUUID(), hid = randomUUID(), oid = randomUUID(), sid = randomUUID(), pid = randomUUID(), apid = randomUUID(), P = other.id;
  sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('${apid}', 'Quinn', 'Example', '${person("att-apply").email}', 'documents_submitted'); insert into hr.staff_applications(profile_id, submitted_at) values ('${apid}', now())`);
  sql(`set session_replication_role = replica; insert into hr.leave_requests(id, profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, note, status, created_by) select '${lid}', '${P}', id, current_date + 40, current_date + 40, 'days', 1, 7.6, 'A family trip', 'pending', '${P}' from hr.leave_types where tenant_id = '${rtoOf()}' and not requires_balance order by code limit 1;
    delete from hr.optional_holiday_requests where holiday_id in (select id from hr.public_holidays where name = 'E2E optional day' and tenant_id = '${rtoOf()}'); delete from hr.public_holidays where name = 'E2E optional day' and tenant_id = '${rtoOf()}'; insert into hr.public_holidays(id, holiday_date, name, is_optional) values ('${hid}', current_date + 50, 'E2E optional day', true); insert into hr.optional_holiday_requests(id, profile_id, holiday_id, created_by, status) values ('${oid}', '${P}', '${hid}', '${P}', 'pending');
    insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E approvals', 'fortnightly', date_trunc('week', current_date - 20)::date); insert into hr.pay_periods(id, schedule_id, start_date, end_date, pay_date, status) values ('${pid}', '${sid}', current_date - 16, current_date - 3, current_date, 'open');
    insert into hr.employee_pay(profile_id, pay_schedule_id) values ('${P}', '${sid}') on conflict (profile_id) do update set pay_schedule_id = excluded.pay_schedule_id;
    insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${P}', 'punch_in', (current_date - 9 + time '09:00') at time zone 'Australia/Melbourne', 'web', '${P}'), ('${P}', 'punch_out', (current_date - 9 + time '17:00') at time zone 'Australia/Melbourne', 'web', '${P}')`);
  for (const phone of [false, true]) {
    const c = await browser.newContext({ baseURL, viewport: phone ? { width: 390, height: 780 } : { width: 1280, height: 800 } }), page = await c.newPage(); await signInAsAdmin(page, admin.email);
    const check = async (reason: string | null, send: ReturnType<Page["getByTestId"]>) => {
      const drawer = page.getByRole("dialog").last(), scope = reason === "leave-opening-reason" ? page.getByTestId("leave-opening") : drawer, box = reason ? scope.getByTestId(reason) : scope.locator("textarea");
      await expect(scope.getByText(/Reason \(at least 5 characters\)/)).toBeVisible(); await expect(send).toBeVisible(); await expect(send).toBeDisabled();
      for (const text of ["     ", "abcd"]) { await box.fill(text); await expect(scope.getByTestId("still-missing")).toContainText("a reason of at least 5 characters"); await expect(send).toBeDisabled(); }
      await box.fill("abcde"); await expect(scope.getByTestId("reason-count")).toContainText("Long enough");
      if (await scope.getByTestId("still-missing").count()) await expect(scope.getByTestId("still-missing")).not.toContainText("a reason"); else await expect(send).toBeEnabled();
      if (scope === drawer) { const b = await send.boundingBox(); expect(b!.x >= 0 && b!.x + b!.width <= page.viewportSize()!.width).toBe(true); await page.keyboard.press("Escape"); const lose = page.getByTestId("discard-changes"); await page.waitForTimeout(300); if (await lose.isVisible()) await lose.click(); await expect(send).toHaveCount(0); }
    };
    await page.goto("/admin/staff/leave?tab=approvals"); await page.getByTestId(`leave-row-${lid}`).getByRole("button", { name: /^Actions for/ }).click(); await page.getByTestId(`leave-reject-${lid}`).click(); await check("leave-decision-note", page.getByTestId("leave-decision-confirm"));
    await page.goto("/admin/staff/leave?tab=opening"); await check("leave-opening-reason", page.getByTestId("leave-opening-save"));
    await page.goto(`/admin/staff/timesheets?period=${pid}`); await expect(page).toHaveURL(/staff\/attendance\?.*tab=hours/);
    await page.getByTestId(`timesheet-row-${P}`).click(); await page.getByTestId(`timesheet-reject-${P}`).click(); await check("decision-note", page.getByTestId("decision-confirm"));
    await page.getByTestId(`timesheet-row-${P}`).click(); await page.locator("[data-testid^='punch-correct-']").first().click(); await check("correction-reason", page.getByTestId("correction-save"));
    await page.goto(`/admin/staff/employees/${apid}`); await staffAction(page, "reject"); await check("staff-decision-note", page.getByTestId("staff-decision-confirm"));
    await page.goto("/admin/users"); await page.getByRole("button", { name: "Invite user" }).click(); await check("invite-reason", page.getByRole("dialog").last().getByRole("button", { name: "Send invite" }));
    await c.close();
  }
  sql(`set session_replication_role = replica; delete from hr.staff_applications where profile_id = '${apid}'; delete from hr.staff_profiles where id = '${apid}'; delete from hr.leave_requests where id = '${lid}'; delete from hr.optional_holiday_requests where id = '${oid}'; delete from hr.public_holidays where id = '${hid}'; delete from hr.employee_pay where profile_id = '${P}'; delete from hr.pay_periods where id = '${pid}'; delete from hr.pay_schedules where id = '${sid}'; delete from hr.time_events where profile_id = '${P}'`);
});

test("an installer: uploaded by an Admin, downloaded by staff, never seen by a student; a cancelled computer", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const c = await browser.newContext({ baseURL }), page = await c.newPage();
  await signInAsAdmin(page, admin.email);
  sql(`update hr.att_settings set download_on = true where tenant_id = '${rtoOf()}'`); // as it starts, also after a run that stopped half way
  await page.goto("/admin/settings/attendance");
  await page.getByRole("button", { name: "Desktop app", exact: true }).click();
  await page.getByTestId("upload-version").click();
  await page.getByTestId("upload-file").setInputFiles({ name: "Skyline_1.0.0_setup.exe", mimeType: "application/octet-stream", buffer: Buffer.concat([Buffer.from("MZ"), randomBytes(200_000)]) });
  await page.getByTestId("upload-send").click();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  // INSTALL-BUTTON: off, staff see nothing and an Admin a grey line; the switch sits beside the message
  await page.getByTestId("download-switch").getByRole("switch").click();
  await expect(page.getByTestId("download-note")).toContainText("Uploaded 1.0.0. Staff cannot see it until you switch on Download link.");
  await expect(page.getByTestId("desktop-app-off")).toBeVisible(); await expect(page.getByTestId("get-desktop-app")).toHaveCount(0);
  await picture(page, "9-settings-uploaded");
  { const c0 = await browser.newContext({ baseURL }), s = await c0.newPage(); await enter(s, other.email, "/staff"); await expect(s.getByRole("link", { name: "My profile" }).first()).toBeVisible({ timeout: 60_000 }); await s.waitForTimeout(1500); await expect(s.getByTestId("desktop-app-off")).toHaveCount(0); await expect(s.getByTestId("get-desktop-app")).toHaveCount(0); await c0.close(); }
  await page.getByTestId("download-switch").getByRole("switch").click();
  await expect(page.getByTestId("get-desktop-app")).toBeVisible(); await expect(page.getByTestId("desktop-app-off")).toHaveCount(0);
  await picture(page, "settings-desktop-app");
  await page.getByRole("row").filter({ hasText: "Alex Example" }).getByTestId("cancel-device").first().click();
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
  await theirs.waitForTimeout(3000); await expect(theirs.getByTestId("get-desktop-app")).toHaveCount(0);
  await c3.close();
  // an agency on a computer: one install button, and only when the browser offers it
  const agent2 = await createStudentLogin("att-agency"); sql(`set session_replication_role = replica; update public.agency_memberships set role = 'agent', student_id = null where agency_id = '${agent2.agency}'`);
  const c4 = await browser.newContext({ baseURL }), agency = await c4.newPage();
  await signInThroughTheForm(agency, agent2.email); await expect(agency.getByRole("link", { name: "Bookings" }).first()).toBeVisible({ timeout: 60_000 });
  await expect(agency.getByTestId("install-computer")).toHaveCount(0); await expect(agency.getByTestId("get-desktop-app")).toHaveCount(0);
  await agency.evaluate(() => window.dispatchEvent(Object.assign(new Event("beforeinstallprompt"), { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: "dismissed" }) })));
  await expect(agency.getByTestId("install-computer")).toHaveText(/^Install \S+ on this computer$/);
  await c4.close();
});

test("ATTENDANCE-TABLE: late, long break, no punch out, on leave, holiday; day, week, month, phone and dark", async ({ page }) => {
  test.setTimeout(180_000);
  // a past Monday to Sunday with made-up people
  const mon = sql("select date_trunc('week', now() at time zone 'Australia/Melbourne')::date - 21"), day = (n: number) => sql(`select '${mon}'::date + ${n}`);
  const mel = sql(`select id from hr.att_divisions where tenant_id = '${rtoOf()}' and (name = 'Melbourne')`);
  sql(`set session_replication_role = replica; update hr.att_rules set starts_on = '${mon}'::date - 60 where scope = 'division' and starts_on = (select min(starts_on) from hr.att_rules where scope_id = '${mel}') and scope_id = '${mel}';
    delete from hr.public_holidays where holiday_date between '${mon}' and '${mon}'::date + 6; insert into hr.public_holidays(holiday_date, name, state, status) values ('${mon}'::date + 4, 'Example Day', 'VIC', 'confirmed')`);
  sql(`set session_replication_role = replica; insert into hr.att_log(action, detail, at) values ('settings', '{"changed":{"attendance_on":{"from":false,"to":true}}}', '${mon}'::date - 60)`);
  const names = ["Bailey", "Casey", "Drew", "Emery"], people: Record<string, string> = { Alex: worker.id };
  for (const n of names) people[n] = (await staff(n, "Example")).id;
  sql("set session_replication_role = replica; update hr.staff_profiles set status = 'inactive' where first_name = 'Zz'; update hr.staff_profiles set created_at = now() - interval '90 days' where last_name = 'Example'");
  const punch = (who: string, n: number, events: [string, string][]) => {
    const [d, id] = [day(n), randomUUID()];
    sql(`set session_replication_role = replica; insert into hr.att_days(id, profile_id, work_date, division_id, rules) values ('${id}', '${people[who]}', '${d}', '${mel}', hr.att_rules_for('${people[who]}', '${d}'));` + events.map(([kind, at]) => { const [k, b] = kind.split(":"); return `insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place, place_division_id) values ('${people[who]}', '${id}', '${k}', ${b ? `'${b}'` : "null"}, (timestamp '${d} ${at}') at time zone 'Australia/Melbourne', 'web', 'inside', '${mel}');`; }).join(""));
  };
  const good: [string, string][] = [["in", "08:55"], ["break_start:tea", "10:30"], ["break_end", "10:44"], ["break_start:lunch", "12:30"], ["break_end", "13:00"], ["out", "17:45"]];
  sql(`set session_replication_role = replica; delete from hr.att_events where day_id in (select id from hr.att_days where work_date between '${mon}' and '${mon}'::date + 6); delete from hr.att_days where work_date between '${mon}' and '${mon}'::date + 6`);
  for (const w of ["Alex", "Bailey", "Casey"]) for (const n of [1, 2, 3]) punch(w, n, good);
  punch("Alex", 0, good); punch("Bailey", 0, [["in", "09:40"], ["break_start:lunch", "12:30"], ["break_end", "13:12"], ["out", "15:30"]]); punch("Casey", 0, [["in", "09:00"]]);
  // the rest of that month, so the month picture has something to show
  sql(`set session_replication_role = replica; with n as (select p.id as person, d::date as day, gen_random_uuid() as id, row_number() over () as k from (values ('${people.Alex}'::uuid), ('${people.Bailey}'), ('${people.Casey}'), ('${people.Drew}'), ('${people.Emery}')) p(id), generate_series(date_trunc('month', '${mon}'::date), '${mon}'::date - 1, interval '1 day') d where extract(isodow from d) < 6),
    a as (insert into hr.att_days(id, profile_id, work_date, division_id, rules) select id, person, day, '${mel}', hr.att_rules_for(person, day) from n where k % 11 <> 0 on conflict do nothing returning id, profile_id, work_date)
    insert into hr.att_events(profile_id, day_id, kind, break_key, at, source, place, place_division_id) select a.profile_id, a.id, e.kind, e.b, (a.work_date + e.t::time) at time zone 'Australia/Melbourne', 'web', 'inside', '${mel}' from a, (values ('in', null, '08:50'), ('break_start', 'lunch', '12:30'), ('break_end', null, '12:58'), ('out', null, '17:45')) e(kind, b, t) where not (e.kind = 'out' and extract(day from a.work_date)::int % 9 = 0)`);
  sql(`set session_replication_role = replica; insert into hr.leave_requests(profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select '${people.Drew}', id, '${mon}', '${mon}', 'days', 1, 7.6, 'approved', (select auth_user_id from public.cms_users where email = '${admin.email}') from hr.leave_types where tenant_id = '${rtoOf()}' order by sort_order limit 1`);
  await signInAsAdmin(page, admin.email); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/staff/attendance?date=${mon}`);
  const row = (n: string) => page.getByTestId("att-row").filter({ hasText: `${n} Example` });
  await expect(row("Alex")).toHaveAttribute("data-status", "out"); await addColumns(page, "Done / Not done");
  await expect(row("Bailey")).toContainText("Late by 40 min"); await expect(row("Bailey").getByTestId("done")).toContainText("Lunch over by 12 min"); await expect(row("Bailey").getByTestId("done")).toContainText(/short/);
  await expect(row("Casey")).toHaveAttribute("data-status", "missing"); await expect(row("Casey").getByTestId("done")).toContainText("No punch out");
  await expect(row("Drew")).toHaveAttribute("data-status", "leave"); await expect(row("Emery").getByTestId("done")).toContainText("No punch in");
  // everything that needs somebody is behind one button, in one drawer
  await expect(page.getByTestId("att-to-fix")).toContainText(/^\d+ to fix$/); await page.getByTestId("att-to-fix").click();
  await expect(page.getByTestId("need-division")).toContainText("a division"); await expect(page.getByTestId("no-staff-record")).toContainText("no staff record"); await page.keyboard.press("Escape"); await expect(page.getByTestId("to-fix-drawer")).toHaveCount(0);
  const flat = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no sideways scrolling").toBeLessThanOrEqual(0);
  await flat(); await picture(page, "4-attendance-day");
  await page.getByRole("button", { name: "Net work" }).click(); await expect(page.locator("th[aria-sort]")).toHaveCount(1);
  await page.getByTestId("tile-late").click(); await expect(page.getByTestId("att-row")).toHaveCount(1); await page.getByTestId("tile-late").click();
  await page.getByTestId("tile-no_out").click(); await expect(row("Casey")).toHaveCount(1); await expect(row("Alex")).toHaveCount(0); await page.getByTestId("tile-no_out").click();
  await page.goto(`/admin/staff/attendance?date=${day(4)}`); await page.getByTestId("att-off").first().click(); await expect(row("Emery")).toHaveAttribute("data-status", "holiday"); await expect(row("Emery").getByTestId("done")).toHaveAttribute("data-result", "none");
  await page.goto(`/admin/staff/attendance?view=week&date=${mon}`);
  const cell = (n: string, d: string) => page.getByTestId("grid-row").filter({ hasText: `${n} Example` }).locator(`[data-date="${d}"]`);
  await expect(cell("Alex", mon)).toBeVisible(); await expect(cell("Bailey", mon)).toHaveAttribute("data-look", "Something missing"); await expect(cell("Casey", mon)).toHaveAttribute("data-look", "No punch in or out");
  await expect(cell("Drew", mon)).toHaveAttribute("data-look", "Leave"); await expect(cell("Emery", day(4))).toHaveAttribute("data-look", "Public holiday"); await expect(cell("Emery", day(5))).toHaveAttribute("data-look", "Nothing expected");
  await flat(); await picture(page, "5-attendance-week");
  await cell("Bailey", mon).click(); await expect(page.getByTestId("timeline")).toBeVisible(); await expect(page).toHaveURL(new RegExp(`day=${mon}`)); await page.keyboard.press("Escape");
  await page.getByTestId("view-month").click(); await expect(page.getByTestId("grid-row").first().getByTestId("day-cell").nth(27)).toBeVisible(); await flat(); await picture(page, "6-attendance-month");
  await page.evaluate(() => document.documentElement.classList.add("dark")); await picture(page, "6b-attendance-month-dark");
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/admin/staff/attendance?date=${mon}`);
  await expect(row("Bailey")).toBeVisible(); await flat(); await picture(page, "7-attendance-phone-day"); await row("Bailey").scrollIntoViewIfNeeded(); await picture(page, "7b-attendance-phone-day-cards");
  await page.goto(`/admin/staff/attendance?view=month&date=${mon}`); await expect(cell("Alex", mon)).toBeVisible(); await flat(); await page.getByTestId("grid-row").first().scrollIntoViewIfNeeded(); await picture(page, "8-attendance-phone-month");
  await page.goto(`/admin/settings/attendance?tab=people&person=${people.Emery}`); await expect(page.getByTestId("save-person")).toBeVisible();
});

/** The 6-digit code of an authenticator app for its key (RFC 6238). */
const totp = (secret: string): string => {
  const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ["geolocation"], geolocation: OFFICE, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1" };
const punches = (id: string) => sql(`select count(*) || ':' || coalesce(string_agg(source, ','), '') from hr.att_events where profile_id = '${id}'`);

test("QR-TO-COMPUTER: a scan punches in signed in, signed out and after a two-step code, at 390 px; never twice, not from elsewhere", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  sql(`update hr.att_settings set attendance_on = true, agent_on = true where tenant_id = '${rtoOf()}'`);
  sql("insert into hr.att_office_codes(division_id) select id from hr.att_divisions d where name = 'Melbourne' and not exists (select 1 from hr.att_office_codes c where c.division_id = d.id and c.stopped_at is null)");
  const code = sql("select code from hr.att_office_codes c join hr.att_divisions d on d.id = c.division_id where d.name = 'Melbourne' and c.stopped_at is null");
  const scanned = async (page: Page) => {
    await expect(page.getByRole("heading", { name: /^You are punched in, \d{1,2}:\d\d [ap]m\.$/ })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("start-computer")).toHaveText("Now start your computer.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  };
  /** On the sign-in page the scan led to, as a person does. */
  const signInHere = async (page: Page, email: string) => { await page.locator('input[name="email"]').fill(email); await page.locator('input[name="password"]').fill(PASSWORD); await page.getByRole("button", { name: /^sign in$/i }).last().click(); };
  // signed in: no tap; again: already punched in
  const a = await staff("Sam", "Example"), c1 = await browser.newContext({ baseURL, ...IPHONE }), p1 = await c1.newPage();
  await enter(p1, a.email, `/punch/${code}`); await scanned(p1); await picture(p1, "qr-scan-390");
  await p1.goto(`/punch/${code}`); await expect(p1.getByRole("heading", { name: "You are already punched in" })).toBeVisible({ timeout: 45_000 }); expect(punches(a.id)).toBe("1:qr"); await c1.close();
  // signed out: after sign-in, without scanning again
  const b = await staff("Robin", "Example"), c2 = await browser.newContext({ baseURL, ...IPHONE }), p2 = await c2.newPage();
  await p2.goto(`/punch/${code}`); await p2.waitForURL(/\/login/); await signInHere(p2, b.email); await scanned(p2); expect(punches(b.id)).toBe("1:qr"); await c2.close();
  // away from the office: refused; no location: punched in, the manager checks it
  const d = await staff("Jamie", "Example"), c3 = await browser.newContext({ baseURL, ...IPHONE, geolocation: { ...OFFICE, latitude: -37.9 } }), p3 = await c3.newPage();
  await enter(p3, d.email, `/punch/${code}`); await expect(p3.getByRole("heading", { name: "You are not punched in" })).toBeVisible({ timeout: 45_000 }); expect(punches(d.id)).toBe("0:"); await expect(p3.getByTestId("start-computer")).toHaveCount(0);
  await c3.clearPermissions(); await p3.goto(`/punch/${code}`); await scanned(p3); await expect(p3.getByText(/so your manager will check this punch/)).toBeVisible(); expect(punches(d.id)).toBe("1:qr"); await c3.close();
  // two-step sign-in: the code, then the punch by itself
  const e = await staff("Casey", "Example"), c4 = await browser.newContext({ baseURL, ...IPHONE }), p4 = await c4.newPage(), was = sql(`select mode from public.staff_mfa_settings where tenant_id = '${rtoOf()}'`);
  sql("set session_replication_role = replica; update public.staff_mfa_settings set mode = 'required'");
  try {
    await p4.goto(`/punch/${code}`); await p4.waitForURL(/\/login/); await signInHere(p4, e.email);
    await p4.getByTestId("mfa-enrol").click({ timeout: 45_000 }); expect(punches(e.id)).toBe("0:");
    const secret = (await p4.getByTestId("mfa-step-up").locator("code").textContent()) ?? "";
    await p4.getByTestId("mfa-code").fill(totp(secret)); await p4.getByTestId("mfa-verify").click(); await scanned(p4); expect(punches(e.id)).toBe("1:qr");
  } finally { sql(`set session_replication_role = replica; update public.staff_mfa_settings set mode = '${was}'`); }
  await c4.close();
});

test("QR-TO-COMPUTER: the board says starting, not started and no computer linked; the minutes to start are a setting", async ({ page }) => {
  test.setTimeout(150_000);
  const make = async (first: string, mins: number, linked: boolean, started?: number) => {
    const s = await staff(first, "Computer");
    if (linked) sql(`insert into hr.att_devices(profile_id, token_hash, name, autostart) values ('${s.id}', '${randomBytes(32).toString("hex")}', 'ZZ-${first}', '${first === "Late" ? "blocked" : "on"}'); insert into hr.att_notice_acceptances(profile_id, version) select '${s.id}', max(version) from hr.att_notices`);
    sql(`with d as (insert into hr.att_days(profile_id, work_date, division_id, rules) select '${s.id}', (now() at time zone 'Australia/Melbourne')::date, id, hr.att_rules_for('${s.id}', (now() at time zone 'Australia/Melbourne')::date) from hr.att_divisions where tenant_id = '${rtoOf()}' and name = 'Melbourne' returning id)
      insert into hr.att_events(profile_id, day_id, kind, at, source, place) select '${s.id}', id, 'in', now() - interval '${mins} minutes', 'qr', 'inside' from d`);
    if (started) sql(`update hr.att_computer_starts set started_at = punched_at + interval '${started} minutes' where profile_id = '${s.id}'`);
    return s;
  };
  sql("set session_replication_role = replica; update hr.staff_profiles set last_name = 'Earlier' where last_name = 'Computer'"); // people of an earlier run
  await make("Starting", 2, true); await make("Missing", 20, true); await make("Late", 30, true, 8); await make("Intime", 30, true, 3); await make("Without", 20, false);
  await signInAsAdmin(page, admin.email); await page.goto("/admin/staff/attendance"); await page.getByTestId("att-search").fill("Computer");
  const row = (n: string) => page.getByTestId("att-row").filter({ hasText: `${n} Computer` }); await addColumns(page, "Computer");
  await expect(row("Starting")).toHaveAttribute("data-status", "starting", { timeout: 45_000 }); await expect(row("Starting")).toContainText("Starting computer");
  await expect(row("Missing")).toHaveAttribute("data-status", "not_started"); await expect(row("Missing")).toContainText("Computer not started"); await expect(row("Missing")).toContainText(/to now \((20|21) min\)/);
  await expect(row("Late")).toContainText(/Not started .+ to .+ \(8 min\)/); await expect(row("Late").getByTestId("autostart-off")).toHaveText("Auto-start is off");
  await expect(row("Intime")).not.toContainText(/not started/i); await expect(row("Intime").getByTestId("autostart-off")).toHaveCount(0);
  await expect(row("Without")).toContainText("No computer linked"); await expect(row("Without")).not.toContainText("Computer not started");
  await page.setViewportSize({ width: 1680, height: 1050 }); await page.getByTestId("att-table").scrollIntoViewIfNeeded(); await picture(page, "qr-board"); await page.setViewportSize({ width: 1280, height: 720 });
  await row("Late").click(); await expect(page.getByTestId("computer-gap")).toContainText("(8 min)"); await picture(page, "qr-day");
  await page.goto("/admin/settings/attendance"); const field = page.getByTestId("start-minutes"); await expect(field).toHaveValue("5", { timeout: 45_000 });
  await field.fill("7"); await page.getByRole("button", { name: "Save", exact: true }).first().click(); await expect.poll(() => sql(`select start_minutes from hr.att_settings where tenant_id = '${rtoOf()}'`)).toBe("7"); sql(`update hr.att_settings set start_minutes = 5 where tenant_id = '${rtoOf()}'`);
});

test("MENU-ONE-ACTIVE: every admin menu link has one active link and one open group", async ({ page }) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page, admin.email); await page.setViewportSize({ width: 1440, height: 900 });
  const nav = page.locator("aside nav, aside").first(), groups = nav.locator("button.admin-nav-module");
  await expect(groups.first()).toBeVisible();
  await page.addStyleTag({ content: "*{transition:none!important}" });
  // every link: open each group in turn
  const links = new Map<string, string>(); // address -> its group
  for (const a of await nav.locator("a.admin-nav-item").all()) links.set((await a.getAttribute("href")) ?? "", "");
  for (let i = 0, n = await groups.count(); i < n; i++) {
    const g = groups.nth(i), name = (await g.getAttribute("title")) ?? "";
    if ((await g.getAttribute("aria-expanded")) !== "true") await g.click();
    await expect(g).toHaveAttribute("aria-expanded", "true");
    for (const a of await g.locator("xpath=following-sibling::ul").locator("a.admin-nav-item").all()) links.set((await a.getAttribute("href")) ?? "", name);
  }
  expect(links.size).toBeGreaterThan(40);
  const wrong: string[] = [];
  for (const [to, group] of links) {
    if (!to.startsWith("/admin")) continue;
    await page.evaluate((u) => { window.history.pushState({}, "", u); window.dispatchEvent(new PopStateEvent("popstate")); }, to);
    await page.waitForTimeout(150);
    if (new URL(page.url()).pathname + new URL(page.url()).search !== to) continue; // an address that leads on to another page
    const look = () => nav.evaluate((el) => ({ active: [...el.querySelectorAll('a.admin-nav-item[aria-current="page"]')].map((a) => a.getAttribute("href")), open: [...el.querySelectorAll('button.admin-nav-module[aria-expanded="true"]')].map((b) => b.getAttribute("title")) }));
    const off = (seen: Awaited<ReturnType<typeof look>>) => seen.active.length !== 1 || seen.active[0] !== to || seen.open.length > 1 || (group && seen.open[0] !== group);
    let seen = await look();
    for (let i = 0; i < 20 && off(seen); i++) { await page.waitForTimeout(150); seen = await look(); } // a slow computer: the menu follows a moment later
    if (off(seen)) wrong.push(`${group} ${to}: ${JSON.stringify(seen)}`);
  }
  expect(wrong).toEqual([]);
  await page.goto("/admin/settings/attendance"); await expect(page.getByTestId("attendance-settings")).toBeVisible(); await picture(page, "10-menu-settings-attendance");
  await page.goto("/admin/settings"); await expect(page.getByRole("heading", { name: "Website settings", exact: true })).toBeVisible();
});
