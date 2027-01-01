import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseGeoscapeResponse } from "../supabase/functions/_shared/validation/address";
import { createAdmin, pick, pressNextTooOften, resetRateLimits, setHrMailMode, signInAsAdmin, signInThroughTheForm, signOutEverywhere, signedInClient, rtoOf, sql, staffAt, choose, selectOf, applyAsStaff, inDays, linkToken, onboard, pdfFor, staffAction, staffActions, staffAdmin, staffTab, waitForHrMail, words } from "./support";

/**
 * HRMS (time & attendance, leave, public holidays, pay periods, Payroll and Xero) in the browser, against the LOCAL lab only.
 * The seeded schedules start in the future (Nov/Dec 2026), so the suite creates its own schedules anchored in January 2026
 * and puts the test employees on them: the period that holds "today" exists for both. The manager and the employee are two
 * people (a decision on one's own record is refused), and the admin is a CMS admin without a staff record.
 */
test.describe.configure({ mode: process.env.E2E_ALL === "1" ? "default" : "serial" }); // E2E_ALL=1: carry on after a failure, to see every one
test.beforeEach(() => { resetRateLimits(); });
test.afterEach(async () => { await setHrMailMode("ok"); });

const RUN = Date.now();
const FORTNIGHTLY = `E2E Fortnightly ${RUN}`;
const MONTHLY = `E2E Monthly ${RUN}`;
let admin: { email: string; id: string }; let adminClient: SupabaseClient;
let manager: { id: string; email: string }; let employee: { id: string; email: string }; let monthlyEmployee: { id: string; email: string };
let fortnightlyId = ""; let monthlyId = ""; let currentPeriodId = ""; let monthlyPeriodId = ""; let leaveRequestId = "";
const today = (): string => sql("select hr.local_date(now())");

async function rpc(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as Record<string, unknown>;
}
// STAFF-PORTAL (2026-12-02): My HR is split into menu pages; Timesheet holds the punch card and the timesheet, Leave the leave and holidays.
const PAGE_MARK: Record<string, string> = { "/staff/timesheet": "my-hr-punch", "/staff/leave": "my-hr-leave", "/staff": "staff-dashboard" };
async function openMyHr(page: Page, email: string, path = "/staff/timesheet"): Promise<void> {
  await signOutEverywhere(page);
  await signInThroughTheForm(page, email);
  // The sign-in page sends staff to their portal itself; leaving before that cancels the sign-in request.
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.goto(path);
  await expect(page.getByTestId(PAGE_MARK[path])).toBeVisible();
}

/** HOURS-BULK-APPROVAL (2026-12-25): a period is locked only after its last day, so what the earlier tests put into the running fortnight is moved into the one before it. */
function moveToEndedPeriod(): void {
  const ended = sql(`select b.id from hr.pay_periods a join hr.pay_periods b on b.schedule_id = a.schedule_id and b.end_date = a.start_date - 1 where a.id = '${currentPeriodId}'`);
  sql(`begin; set local session_replication_role = replica;
    update hr.time_events set at = at - interval '14 days' where profile_id = '${employee.id}';
    update hr.leave_requests set start_date = start_date - 14, end_date = end_date - 14 where profile_id = '${employee.id}';
    update hr.public_holidays set holiday_date = holiday_date - 14 where name = 'E2E Review Day ${RUN}'; commit;`);
  currentPeriodId = ended;
}

test.beforeAll(async () => {
  sql(`update hr.att_settings set attendance_on = false where tenant_id = '${rtoOf()}'`); // these tests use the old clock (ONE-PUNCH: while attendance is off)
  admin = await createAdmin("hrms-admin");
  adminClient = await signedInClient(admin.email);
  manager = await staffAt(adminClient, "hrms-mgr", "active");
  employee = await staffAt(adminClient, "hrms-emp", "active");
  monthlyEmployee = await staffAt(adminClient, "hrms-monthly", "active");
  // the running fortnight needs a day behind today for a shift and free weekdays ahead for leave and a holiday: near either end the other week starts it
  const dayOfFortnight = Number(sql("select (hr.local_date(now()) - date '2026-01-05') % 14")), anchorDate = dayOfFortnight < 2 || dayOfFortnight > 8 ? "2026-01-12" : "2026-01-05";
  const fortnightly = await rpc(adminClient, "hr_admin_schedule_save", { p_id: null, p_schedule: { name: FORTNIGHTLY, frequency: "fortnightly", anchorDate, payDateOffsetDays: 3 } });
  const monthly = await rpc(adminClient, "hr_admin_schedule_save", { p_id: null, p_schedule: { name: MONTHLY, frequency: "monthly", anchorDate: "2026-01-01", payDateOffsetDays: 0 } });
  fortnightlyId = fortnightly.id as string; monthlyId = monthly.id as string;
  // The manager runs the team; everyone joined at the start of the year so holidays and service count.
  sql(`update hr.employment set manager_id = '${manager.id}', joining_date = date '2026-01-05' where profile_id in ('${employee.id}', '${monthlyEmployee.id}')`);
  sql(`update hr.employment set joining_date = date '2026-01-05' where profile_id = '${manager.id}'`);
  // A match is only accepted for somebody in the list read from Xero.
  sql(`insert into hr.xero_employees(xero_employee_id, first_name, last_name, status) values ('XERO-EMP-${RUN}', 'XERO-EMP-${RUN}', '', 'ACTIVE'), ('XERO-MON-${RUN}', 'XERO-MON-${RUN}', '', 'ACTIVE')`);
  await rpc(adminClient, "hr_admin_employee_pay_save", { p_profile: employee.id, p_pay: { payScheduleId: fortnightlyId, payBasis: "hourly", rate: 40, xeroEmployeeId: `XERO-EMP-${RUN}` } });
  await rpc(adminClient, "hr_admin_employee_pay_save", { p_profile: monthlyEmployee.id, p_pay: { payScheduleId: monthlyId, payBasis: "salary", rate: 78000, xeroEmployeeId: `XERO-MON-${RUN}` } });
  currentPeriodId = sql(`select id from hr.pay_periods where schedule_id = '${fortnightlyId}' and current_date between start_date and end_date`);
  monthlyPeriodId = sql(`select id from hr.pay_periods where schedule_id = '${monthlyId}' and end_date < hr.local_date(now()) order by end_date desc limit 1`); // the month that has ended
  expect(currentPeriodId).toMatch(/^[0-9a-f-]{36}$/);
  expect(monthlyPeriodId).toMatch(/^[0-9a-f-]{36}$/);
  // An opening annual leave balance so a request can be approved.
  await rpc(adminClient, "hr_admin_leave_adjust", { p_profile: employee.id, p_type: sql("select id from hr.leave_types where code = 'annual'"), p_hours: 38, p_reason: "E2E opening balance", p_kind: "opening" });
});

test("the HR menu has one Attendance item (its hours tab and the pay schedule keep their old addresses), Leave, Public Holidays and Payroll, and each page loads", async ({ page }) => {
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/timesheets");
  const sidebar = page.locator("aside").filter({ has: page.getByRole("button", { name: "HR", exact: true }) }).first();
  await expect(page).toHaveURL(/\/admin\/staff\/attendance\?tab=hours$/);
  for (const href of ["/admin/staff/attendance", "/admin/staff/leave", "/admin/staff/holidays", "/admin/staff/payroll"]) await expect(sidebar.locator(`a[href="${href}"]`)).toHaveCount(1);
  for (const href of ["/admin/staff/timesheets", "/admin/staff/pay-schedules"]) await expect(sidebar.locator(`a[href="${href}"]`)).toHaveCount(0);
  expect(sql(`select string_agg(id, ',' order by sort_order) from public.admin_menu_items where parent_id = 'staff' and is_enabled`)).toBe("agency_staff,staff_trainer_hours,staff_timesheets,staff_leave,staff_pay_schedules,staff_locations,staff_holidays,staff_xero,staff_templates");
  await expect(page.getByTestId("timesheet-table")).toBeVisible();
  await page.goto("/admin/staff/leave");
  await expect(page.getByTestId("leave-add-open")).toBeVisible();
  await page.goto("/admin/staff/pay-schedules");
  await expect(page.getByTestId(`schedule-${fortnightlyId}`)).toBeVisible();
  await expect(page.getByTestId("hr-settings")).toBeVisible();
  await page.goto("/admin/staff/holidays");
  await expect(page.getByTestId("holiday-table")).toBeVisible();
  // the page opens on this year: the first Tuesday of its November
  const cup = sql("select d::date from generate_series(date_trunc('year', public.institution_today()) + interval '10 months', date_trunc('year', public.institution_today()) + interval '10 months 6 days', interval '1 day') d where extract(isodow from d) = 2");
  await expect(page.getByTestId(`holiday-${cup}`)).toContainText("Melbourne Cup Day");
  // PAYROLL-ONE-PLACE: the old address opens HR › Payroll
  await page.goto("/admin/staff/xero-export");
  await expect(page).toHaveURL(/\/admin\/staff\/payroll/); await expect(page.getByTestId("step-hours")).toBeVisible(); await expect(page.getByTestId("step-check")).toHaveAttribute("data-open", "false");
  // The payroll card and leave balances on the employee's page.
  await page.goto(`/admin/staff/employees/${employee.id}?tab=pay`);
  await page.getByTestId("payroll-more-details").locator("summary").click(); await expect(page.locator("dd", { hasText: FORTNIGHTLY })).toBeVisible();
  await page.getByTestId("employee-tab-leave").click(); await expect(page.getByTestId("leave-balance-annual")).toContainText("38 h");
});

test("CALENDAR-HOVER: the mouse over a grey day never moves the month; the arrows, the lists, the keyboard and a click still do", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email);
  const pop = page.getByRole("dialog", { name: "Choose a date" }), grid = pop.getByRole("grid"), heading = pop.locator("button[aria-live]"), day = (name: string) => grid.getByRole("gridcell", { name, exact: false }).first();
  const on = () => grid.getAttribute("aria-activedescendant").then((x) => (x ?? "").slice(-10)), trigger = (id: string) => page.getByTestId(id).locator("xpath=preceding-sibling::button[@data-date-trigger][1]");
  /** Over every day of the six weeks, grey ones first and last, there and back: month and keyboard day stay. */
  const sweep = async (month: string) => {
    const before = await on(), n = await grid.getByRole("gridcell").count(); expect(n).toBe(42);
    for (const k of [...Array(42).keys(), 0, 41, 0, 35, 6]) {
      const b = (await grid.getByRole("gridcell").nth(k).boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      expect(await heading.innerText(), `over day ${k + 1} of the grid`).toContain(month);
    }
    expect(await on()).toBe(before);
  };
  // date only: a grey day at both ends (December 2026 starts on a Tuesday: 30 November is shown first)
  await page.goto("/admin/settings/attendance?tab=pay"); await page.locator("[data-testid=schedule-new]").click();
  const anchor = page.getByTestId("schedule-anchor"); await anchor.fill("2026-12-14"); await trigger("schedule-anchor").click();
  await sweep("December 2026"); await expect(anchor).toHaveValue("2026-12-14");
  await day("30 November 2026").hover(); await expect(day("30 November 2026")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // the keyboard, from the day it was on
  await grid.focus();
  for (const [key, want] of [["ArrowRight", "2026-12-15"], ["ArrowLeft", "2026-12-14"], ["ArrowDown", "2026-12-21"], ["ArrowUp", "2026-12-14"], ["End", "2026-12-20"], ["Home", "2026-12-14"], ["PageDown", "2027-01-14"], ["PageUp", "2026-12-14"], ["Shift+PageUp", "2025-12-14"], ["Shift+PageDown", "2026-12-14"]]) { await page.keyboard.press(key); expect(await on(), key).toBe(want); }
  // the arrows, then the month and year lists
  await pop.getByRole("button", { name: "Next month" }).click(); await expect(heading).toContainText("January 2027"); await sweep("January 2027"); await pop.getByRole("button", { name: "Previous month" }).click(); await expect(heading).toContainText("December 2026");
  await heading.click(); await heading.click(); await pop.getByRole("button", { name: "2027", exact: true }).click(); await pop.getByRole("button", { name: "Feb", exact: true }).click(); await expect(heading).toContainText("February 2027");
  // Enter picks the keyboard day, a click on a grey day picks that date
  await grid.focus(); await page.keyboard.press("Enter"); await expect(pop).toHaveCount(0); await expect(anchor).toHaveValue("2027-02-14");
  await anchor.fill("2026-12-14"); await trigger("schedule-anchor").click(); await day("2 January 2027").click(); await expect(pop).toHaveCount(0); await expect(anchor).toHaveValue("2027-01-02");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // a latest and an earliest date
  await page.goto("/admin/lms/inductions?tab=sessions"); const from = page.locator("#inductions-from"), to = page.locator("#inductions-to");
  await from.locator("xpath=following-sibling::input[1]").fill("2026-12-10"); await to.locator("xpath=following-sibling::input[1]").fill("2026-12-16");
  await from.click(); await sweep("December 2026"); await expect(day("17 December 2026")).toBeDisabled(); await expect(day("16 December 2026")).toBeEnabled(); await page.keyboard.press("Escape");
  await to.click(); await sweep("December 2026"); await expect(day("9 December 2026")).toBeDisabled(); await expect(day("10 December 2026")).toBeEnabled(); await page.keyboard.press("Escape");
  // a date with a time: a click keeps the calendar open and shows the month of the day picked
  await page.goto(`/admin/staff/attendance?tab=hours&period=${currentPeriodId}&open=${employee.id}`); await page.getByTestId("timesheet-add-punch").click();
  const at = page.getByTestId("correction-at"); await at.fill("2026-12-14T09:30"); await trigger("correction-at").click(); await sweep("December 2026"); await expect(at).toHaveValue("2026-12-14T09:30");
  await day("2 January 2027").click(); await expect(heading).toContainText("January 2027"); await expect(at).toHaveValue("2027-01-02T09:30"); await sweep("January 2027"); await pop.getByRole("button", { name: "Done" }).click(); await expect(at).toHaveValue("2027-01-02T09:30");
});

test("an active employee sees the new My HR sections and punches in and out with only the valid button offered", async ({ page }) => {
  await openMyHr(page, employee.email);
  // the Staff Portal menu: every page, and no team pages for someone with no reports
  for (const name of ["Home", "Trainer workspace", "My schedule", "Assessments & marking", "Punch in / out", "Leave & holidays", "My documents", "Bookings", "My profile"]) await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Team timesheets" })).toHaveCount(0);
  await page.getByRole("link", { name: "Leave & holidays", exact: true }).first().click();
  for (const id of ["my-hr-leave", "my-hr-holidays"]) await expect(page.getByTestId(id)).toBeVisible();
  await page.getByRole("link", { name: "My profile", exact: true }).first().click();
  await expect(page.getByTestId("my-hr-role")).toBeVisible();
  await page.getByRole("link", { name: "My documents", exact: true }).first().click();
  await expect(page.getByTestId("my-hr-documents")).toBeVisible();
  await page.getByRole("link", { name: "Punch in / out", exact: true }).first().click();
  await expect(page.getByTestId("punch-state")).toHaveText("Off the clock");
  await expect(page.getByTestId("punch-punch_in")).toBeVisible();
  await expect(page.getByTestId("punch-punch_out")).toHaveCount(0);
  await page.getByTestId("punch-punch_in").click();
  await expect(page.getByTestId("punch-state")).toHaveText("Working");
  await expect(page.getByTestId("punch-timer")).toBeVisible();
  await expect(page.getByTestId("punch-break_start")).toHaveCount(0); // DAILY-PUNCH (2026-12-06): one punch in, one out
  await expect(page.getByTestId("punch-punch_out")).toBeVisible();
  await expect(page.getByTestId("punch-punch_in")).toHaveCount(0);
  await page.getByTestId("punch-punch_out").click();
  await expect(page.getByTestId("punch-state")).toHaveText("Off the clock");
  await expect(page.getByTestId("punch-punch_in")).toBeVisible();
  await expect(page.getByTestId("punch-today").locator("li")).toHaveCount(1);
  expect(sql(`select string_agg(kind, ',' order by at) from hr.time_events where profile_id = '${employee.id}'`)).toBe("punch_in,punch_out");
});

test("a leave request goes to the manager, who approves it from Leave approvals; the leave then shows on the employee's timesheet", async ({ page }) => {
  // Next Monday that is still inside the current fortnight (the period runs Monday to Sunday from 2026-01-05).
  const periodEnd = sql(`select end_date from hr.pay_periods where id = '${currentPeriodId}'`);
  const leaveDay = sql(`select min(d)::date::text from generate_series(hr.local_date(now()) + 1, date '${periodEnd}', interval '1 day') d where extract(isodow from d) between 1 and 5 and not hr.is_public_holiday(d::date) and not hr.is_public_holiday(d::date - 14)`); // moveToEndedPeriod moves it back a fortnight
  expect(leaveDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await openMyHr(page, employee.email, "/staff/leave");
  await expect(page.getByTestId("my-leave-balance-annual")).toContainText("38.00 h");
  await page.getByTestId("my-leave-new").click();
  await choose(page.getByTestId("my-leave-type"), { label: "Annual leave" });
  await page.getByTestId("my-leave-start").fill(leaveDay);
  await page.getByTestId("my-leave-note").fill("E2E day off");
  await page.getByTestId("my-leave-send").click();
  await expect(page.getByTestId("my-leave-notice")).toContainText("7.60 h");
  leaveRequestId = sql(`select id from hr.leave_requests where profile_id = '${employee.id}' and status = 'pending'`);
  await expect(page.getByTestId(`my-leave-status-${leaveRequestId}`)).toHaveText("Pending");
  // The manager sees the team links and approves it.
  await openMyHr(page, manager.email, "/staff");
  await expect(page.getByRole("link", { name: "Leave approvals (1)" })).toBeVisible();
  await page.goto("/staff/team/leave");
  await expect(page.getByTestId(`leave-row-${leaveRequestId}`)).toContainText("Annual leave");
  await page.getByTestId(`leave-approve-${leaveRequestId}`).click();
  await page.getByTestId("leave-decision-note").fill("Enjoy");
  await page.getByTestId("leave-decision-confirm").click();
  await expect(page.getByTestId("leave-notice")).toContainText("approved");
  expect(sql(`select status from hr.leave_requests where id = '${leaveRequestId}'`)).toBe("approved");
  expect(sql(`select hr.leave_balance('${employee.id}', (select id from hr.leave_types where code = 'annual'))::text`)).toBe("30.40");
  await openMyHr(page, employee.email, "/staff/leave");
  await expect(page.getByTestId(`my-leave-status-${leaveRequestId}`)).toHaveText("Approved");
  await expect(page.getByTestId("my-leave-balance-annual")).toContainText("30.40 h");
});

test("a confirmed public holiday appears in My HR and on the timesheet; a 'review' holiday is listed but not counted", async ({ page }) => {
  const periodEnd = sql(`select end_date from hr.pay_periods where id = '${currentPeriodId}'`);
  const holiday = sql(`select max(d)::date::text from generate_series(hr.local_date(now()) + 1, date '${periodEnd}', interval '1 day') d where extract(isodow from d) between 1 and 5 and not exists (select 1 from hr.public_holidays h where h.holiday_date in (d::date, d::date - 14) and h.name not like 'E2E Review Day %')
    and not exists (select 1 from hr.leave_requests r where r.profile_id = '${employee.id}' and r.status = 'approved' and d::date between r.start_date and r.end_date)`);
  expect(holiday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  sql(`delete from hr.public_holidays where name like 'E2E Review Day %'`); // rows left by an earlier run of this suite on the same lab
  sql(`insert into hr.public_holidays(holiday_date, name, status) values ('${holiday}', 'E2E Review Day ${RUN}', 'review')`);
  await openMyHr(page, employee.email, "/staff/leave");
  await expect(page.getByTestId(`my-holiday-${holiday}`)).toContainText("To be confirmed");
  // HR confirms it on Public Holidays.
  await signOutEverywhere(page);
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/holidays");
  await choose(page.getByTestId("holiday-year"), holiday.slice(0, 4));
  await page.getByTestId(`holiday-confirm-${holiday}`).click();
  await expect(page.getByTestId("holiday-notice")).toContainText("confirmed");
  await expect(page.getByTestId(`holiday-${holiday}`)).not.toContainText("To review");
  await openMyHr(page, employee.email, "/staff/leave");
  await expect(page.getByTestId(`my-holiday-${holiday}`)).not.toContainText("To be confirmed");
});

test("the manager approves the fortnightly timesheet from Team timesheets; self-approval is not offered", async ({ page }) => {
  // A full shift earlier in the period (the live punches above were seconds apart), so the export has an Ordinary line.
  const uid = sql(`select auth_user_id from hr.staff_profiles where id = '${employee.id}'`);
  sql(`insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${employee.id}', 'punch_in', now() - interval '30 hours', 'web', '${uid}'), ('${employee.id}', 'punch_out', now() - interval '22 hours', 'web', '${uid}')`);
  moveToEndedPeriod();
  await openMyHr(page, manager.email);
  await page.goto("/staff/team/timesheets");
  await choose(page.getByTestId("timesheet-period"), currentPeriodId);
  await expect(page.getByTestId(`timesheet-row-${employee.id}`)).toBeVisible();
  await expect(page.getByTestId(`timesheet-row-${employee.id}`)).toContainText(employee.email); // told apart by the email
  await expect(page.getByTestId(`timesheet-row-${manager.id}`)).toHaveCount(0);
  await expect(page.getByTestId("timesheet-lock")).toHaveCount(0);
  await expect(page.getByTestId("review-left")).toContainText("Review 1 left"); // most of the fortnight is missing
  await page.getByTestId("review-left").click(); const detail = page.getByTestId(`timesheet-detail-${employee.id}`);
  await expect(detail.getByTestId("figure-leave")).toContainText("7.60 h");
  const free = Number(sql(`select count(distinct h.holiday_date) from hr.public_holidays h, hr.pay_periods p where p.id = '${currentPeriodId}' and h.holiday_date between p.start_date and p.end_date and h.status = 'confirmed' and not h.is_optional and h.state = 'VIC' and extract(isodow from h.holiday_date) < 6`));
  await expect(detail.getByTestId("figure-holidays")).toContainText(`${(free * 7.6).toFixed(2)} h`);
  await expect(detail).toContainText("Annual leave"); await expect(detail).toContainText(`E2E Review Day ${RUN}`);
  await expect(page.getByTestId("punch-list").locator("li[data-testid^='punch-']")).toHaveCount(4);
  await expect(detail.getByTestId("figure-worked")).toContainText("8.0");
  // PAYROLL-LIVE-TEST: "Ordinary" is what is really paid (the 8 hours worked), not the normal hours of the fortnight
  await expect(detail.getByTestId("figure-ordinary")).toContainText("8.0"); await expect(detail.getByTestId("figure-normal")).toContainText("76.00 h");
  // every short day needs an answer; the same answer can be used for the other days
  await expect(page.getByTestId(`timesheet-fix-${employee.id}`)).toBeDisabled();
  const first = detail.locator("[data-testid^='problem-']").first(), day = String(await first.getAttribute("data-testid")).replace("problem-", "");
  await page.getByTestId(`fix-${day}-kind-unpaid`).click(); await page.getByTestId(`fix-${day}-reason`).fill("Agreed days off without pay");
  await page.getByTestId(`fix-${day}-copy`).click();
  await page.getByTestId(`timesheet-fix-${employee.id}`).click();
  await expect(detail).toHaveCount(0); await expect(page.getByTestId(`timesheet-row-${employee.id}`)).toContainText("Approved");
  expect(sql(`select status from hr.timesheet_approvals where period_id = '${currentPeriodId}' and profile_id = '${employee.id}'`)).toBe("approved");
});

test("HR locks the fortnightly period (leave accrues) and exports it to Xero; the CSV has Ordinary, Public Holiday and Annual leave lines", async ({ page }) => {
  await signOutEverywhere(page);
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/staff/attendance?tab=hours&period=${currentPeriodId}`);
  await expect(page.getByTestId(`timesheet-row-${employee.id}`)).toBeVisible();
  await page.getByTestId("timesheet-lock").click(); await expect(page.getByTestId("lock-check")).toBeVisible(); await page.getByTestId("lock-confirm").click();
  await expect(page.getByTestId("timesheet-period-status")).toHaveAttribute("data-status", "locked");
  expect(sql(`select status from hr.pay_periods where id = '${currentPeriodId}'`)).toBe("locked");
  expect(sql(`select count(*) from hr.leave_ledger where period_id = '${currentPeriodId}' and profile_id = '${employee.id}' and entry_kind = 'accrual'`)).toBe("3");
  // Correction refused once locked.
  const { error } = await adminClient.rpc("hr_admin_time_correct", { p_profile: employee.id, p_supersedes: null, p_kind: "punch_in", p_at: sql(`select start_date + interval '1 day' from hr.pay_periods where id = '${currentPeriodId}'`), p_reason: "Forgot to punch" });
  expect(error?.message).toContain("locked");
  await page.goto(`/admin/staff/payroll?period=${currentPeriodId}`); await page.getByTestId("payroll-setup-open").click(); await page.getByTestId("setup-more").locator("summary").first().click();
  await page.getByTestId("xero-export").click(); const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = await downloaded;
  const file = sql(`select csv from hr.xero_exports where period_id = '${currentPeriodId}'`); for (const item of ["Public Holiday", "Annual leave", "Ordinary"]) expect(file).toContain(item);
  expect(download.suggestedFilename()).toMatch(/^xero-payroll-.*\.csv$/);
  expect(sql(`select status from hr.pay_periods where id = '${currentPeriodId}'`)).toBe("exported");
  expect(sql(`select csv from hr.xero_exports where period_id = '${currentPeriodId}'`).split("\n")[0]).toBe("EmployeeId,EmployeeName,Date,PayItem,Hours,LeaveType");
});

test("a monthly period with an 8-hour shift is approved, locked and exported too", async ({ page }) => {
  const [inAt, outAt] = sql(`select (end_date - 1 + time '09:00')::text || '|' || (end_date - 1 + time '17:00')::text from hr.pay_periods where id = '${monthlyPeriodId}'`).split("|");
  sql(`insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${monthlyEmployee.id}', 'punch_in', '${inAt}', 'web', (select auth_user_id from hr.staff_profiles where id = '${monthlyEmployee.id}')), ('${monthlyEmployee.id}', 'punch_out', '${outAt}', 'web', (select auth_user_id from hr.staff_profiles where id = '${monthlyEmployee.id}'))`);
  await rpc(adminClient, "hr_timesheet_decide", { p_period: monthlyPeriodId, p_profile: monthlyEmployee.id, p_decision: "approved", p_note: "Started part way through the month" });
  await rpc(adminClient, "hr_admin_period_set_status", { p_period: monthlyPeriodId, p_status: "locked" });
  await signOutEverywhere(page);
  await signInAsAdmin(page, admin.email);
  await page.goto(`/admin/staff/payroll?period=${monthlyPeriodId}`); await page.getByTestId("payroll-setup-open").click(); await page.getByTestId("setup-more").locator("summary").first().click();
  await page.getByTestId("xero-export").click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect.poll(() => sql(`select sum(split_part(l, ',', 5)::numeric) from hr.xero_exports x, regexp_split_to_table(x.csv, E'\\r?\\n') with ordinality q(l, n) where x.period_id = '${monthlyPeriodId}' and n > 1 and l ilike '%ordinary%'`)).toBe("8.00"); // the month may also have public holidays (Christmas)
  expect(sql(`select status from hr.pay_periods where id = '${monthlyPeriodId}'`)).toBe("exported");
  expect(sql(`select count(*) from hr.xero_exports x join hr.pay_periods p on p.id = x.period_id where p.schedule_id in ('${fortnightlyId}', '${monthlyId}')`)).toBe("2");
  expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

// HOURS-BULK-APPROVAL (owner 2026-12-25): made-up people in a fortnight that has ended: two are ready, two missed the same day, one forgot the punch-out and one has no pay rate.
test("approve everybody who is ready in one click, put the others right, then lock and unlock", async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const sid = randomUUID(), pid = randomUUID(), start = sql("select (date_trunc('week', hr.local_date(now())) - interval '21 days')::date"), on = (n: number) => sql(`select date '${start}' + ${n}`);
  const who = Object.fromEntries(["Ada", "Bea", "Cal", "Dee", "Eve", "Fay"].map((f) => [f, randomUUID()])) as Record<string, string>;
  const free = sql(`select coalesce(string_agg(d::date::text, ','), '') from generate_series(date '${start}', date '${start}' + 11, interval '1 day') d where hr.is_public_holiday(d::date)`).split(",").filter(Boolean);
  const work = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].filter((n) => !free.includes(on(n)));
  const last = on(work[3]), same = on(work[1]);
  sql(`set session_replication_role = replica;
    insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Bulk ${RUN}', 'fortnightly', '${start}');
    insert into hr.pay_periods(id, schedule_id, start_date, end_date, pay_date, status) values ('${pid}', '${sid}', '${start}', date '${start}' + 13, date '${start}' + 16, 'open');
    ${Object.entries(who).map(([f, id]) => `insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('${id}', '${f}', 'Bulk${RUN}', 'e2e.${f.toLowerCase()}.${RUN}@example.test', 'active'); insert into hr.employment(profile_id, joining_date, employment_type) values ('${id}', '2026-01-05', 'full_time') on conflict (profile_id) do update set joining_date = excluded.joining_date;
      insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate) values ('${id}', '${sid}', 'hourly', ${f === "Fay" ? "null" : "40"});`).join("\n")}
    insert into hr.time_events(profile_id, kind, at, source, recorded_by) select p.id, k.kind, (d + k.t::time) at time zone public.institution_tz(), 'web', p.id
      from (values ${Object.entries(who).map(([f, id]) => `('${f}', '${id}'::uuid)`).join(", ")}) p(name, id), unnest(array[${work.map((n) => `date '${on(n)}'`).join(", ")}]) d, (values ('punch_in', '09:00'), ('punch_out', '16:36')) k(kind, t)
      where not (p.name in ('Cal', 'Dee') and d = '${same}') and not (p.name = 'Eve' and d = '${last}' and k.kind = 'punch_out') order by d, k.t`);
  const address = `/admin/staff/attendance?tab=hours&period=${pid}`, state = (f: string) => page.getByTestId(`timesheet-row-${who[f]}`);
  const saved = (f: string) => sql(`select status || ' ' || hours from hr.timesheet_approvals where period_id = '${pid}' and profile_id = '${who[f]}'`);
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.goto(address);
  await expect(page.getByTestId("timesheet-period-status")).toContainText("Approving does not pay anyone");
  await expect(page.getByTestId("approve-ready")).toHaveText(/Approve 2 ready/);
  await expect(page.getByTestId(`timesheet-hours-${who.Ada}`)).toContainText("76.0 of 76.0 h"); await expect(state("Eve")).toContainText("Missing punch-out"); await expect(state("Fay")).toContainText("No pay rate");
  // another figure is shown only when it is asked for
  await expect(page.getByTestId(`timesheet-overtime-${who.Ada}`)).toHaveCount(0);
  await page.getByTestId("hours-columns").click(); await page.getByTestId("hours-column-overtime").click(); await expect(page.getByTestId(`timesheet-overtime-${who.Ada}`)).toBeVisible(); await page.getByTestId("hours-column-overtime").click(); await page.keyboard.press("Escape");
  // two admins and a double click: everybody is approved once
  const other = await browser.newContext({ baseURL }), second = await other.newPage(); await signInAsAdmin(second, admin.email); await second.goto(address); await expect(second.getByTestId("approve-ready")).toBeVisible();
  await Promise.all([page.getByTestId("approve-ready").dblclick(), second.getByTestId("approve-ready").click()]);
  await expect(state("Ada")).toContainText("Approved"); await expect(state("Bea")).toContainText("Approved"); await other.close();
  expect(sql(`select count(*) || ' ' || count(distinct profile_id) from hr.timesheet_log where period_id = '${pid}' and action = 'approved'`)).toBe("2 2");
  expect(saved("Ada")).toBe("approved 76.00"); for (const f of ["Cal", "Dee", "Eve", "Fay"]) expect(saved(f)).toBe("");
  await expect(page.getByTestId("review-left")).toHaveText(/Review 4 left/);
  // two people, the same day: every change is shown before anything is saved
  for (const f of ["Cal", "Dee"]) await state(f).getByRole("checkbox").check();
  await page.getByTestId("fix-chosen").click(); const together = page.getByTestId("fix-together");
  await together.getByRole("button", { name: "Worked, forgot to punch" }).click(); const times = together.locator("input[type=time]"); await times.first().fill("09:00"); await times.last().fill("16:36");
  await expect(together.getByTestId("fix-preview-button")).toBeDisabled(); await together.locator("textarea").fill("The office terminal was down"); await together.getByTestId("fix-preview-button").click();
  await expect(together.getByTestId("fix-preview")).toContainText("76.00 h"); await expect(together.getByTestId("fix-preview").locator("[data-ok=true]")).toHaveCount(2); expect(saved("Cal")).toBe("");
  await together.getByTestId("fix-save").click(); await expect(together).toHaveCount(0); await expect(state("Dee")).toContainText("Approved"); expect(saved("Cal")).toBe("approved 76.00");
  expect(sql(`select count(*) from hr.time_events where profile_id = '${who.Cal}' and source = 'correction' and reason = 'The office terminal was down'`)).toBe("2");
  // the rest one after the other
  await page.getByTestId("review-left").click();
  await page.getByTestId(`fix-${last}`).getByRole("button", { name: "Worked, forgot to punch" }).click().catch(() => undefined); // the only answer may be chosen already
  // PAYROLL-LIVE-TEST: a time is never cut off beside its clear button
  const cut = await page.getByTestId(`fix-${last}`).locator("button .truncate").evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)); expect(cut).toEqual([]);
  await page.getByTestId(`fix-${last}`).locator("input[type=time]").last().fill("16:36"); await page.getByTestId(`fix-${last}-reason`).fill("Left through the back door"); await page.getByTestId(`timesheet-fix-${who.Eve}`).click();
  await expect(page.getByTestId(`timesheet-detail-${who.Fay}`)).toBeVisible(); expect(saved("Eve")).toBe("approved 76.00");
  await page.getByTestId("fix-rate-reason").fill("The rate is being agreed"); await page.getByTestId(`timesheet-fix-${who.Fay}`).click(); await expect(page.getByTestId("timesheet-lock")).toBeVisible();
  // changed afterwards: the approval goes
  sql(`insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by) select '${who.Bea}', k, (date '${start}' + 5 + t::time) at time zone public.institution_tz(), 'correction', 'Helped on Saturday', '${who.Bea}' from (values ('punch_in', '10:00'), ('punch_out', '12:00')) x(k, t)`);
  await page.reload(); await expect(state("Bea")).toContainText("Needs a look"); await expect(page.getByTestId("timesheet-lock")).toHaveCount(0);
  await page.getByTestId("review-left").click(); await page.getByTestId(`timesheet-approve-${who.Bea}`).click(); await expect(state("Bea")).toContainText("Approved");
  await page.getByTestId("timesheet-lock").click(); await page.getByTestId("lock-confirm").click(); await expect(page.getByTestId("timesheet-period-status")).toHaveAttribute("data-status", "locked");
  expect(Number(sql(`select count(*) from hr.leave_ledger where period_id = '${pid}' and entry_kind = 'accrual'`))).toBeGreaterThan(0);
  await page.getByRole("button", { name: "More for this period" }).click(); await page.getByTestId("timesheet-unlock").click(); await page.getByRole("dialog").last().getByRole("button", { name: /^Unlock/ }).click();
  await expect(page.getByTestId("timesheet-period-status")).toHaveAttribute("data-status", "open"); expect(sql(`select count(*) from hr.leave_ledger where period_id = '${pid}' and entry_kind = 'accrual'`)).toBe("0");
  sql(`update hr.pay_schedules set is_active = false where id = '${sid}'`);
});

/** A person's details as a pretend Xero would have them: the same as Skyline's, bank and tax too. */
const asXero = (id: string, tfn = "") => `(select hr.xero_here('${id}') || jsonb_build_object('super', (select case when s->>'text' = '' then '{"memberships":[],"lines":0}'::jsonb else jsonb_build_object('memberships', jsonb_build_array(jsonb_build_object('id', 'SM', 'fundId', s->>'fundId', 'number', s->>'member')), 'lines', 1, 'lineId', 'SM') end from (select hr.xero_here('${id}')->'super' s) q), 'bank', coalesce(b || jsonb_build_object('count', 1, 'number', b->>'accountNumber'), '{"count":0}'::jsonb), 'tax', (hr.xero_here('${id}')->'tax') || jsonb_build_object('scale', 'REGULAR', 'tfn', ${tfn ? `'${tfn}'` : `hr.xero_here('${id}')->'tax'->>'tfnReason'`})) from (select hr.xero_bank_full('${id}') b) x)`;
/** Made-up bank and tax details, so that only what a test is about is missing. */
const tfnRule = (on: boolean) => `update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', '${on}'::jsonb) where v.state = 'published' and v.rule_id = (select r.id from public.business_rules r where r.identifier = 'hrms.tfn_required' and r.scope_key = '')`;
const bankAndTax = (id: string) => `update hr.staff_profiles set tax_residency = 'resident', tax_free_threshold = 'yes', study_loan = 'no' where id = '${id}'; insert into hr.employee_tax(profile_id, no_number_reason) values ('${id}', 'PENDING') on conflict do nothing; select hr.bank_store('${id}', '{"accountName":"Lab Person","bsb":"062000","accountNumber":"12344321"}', null);`;

// PAYROLL-ONE-PLACE (owner 2026-12-29; was the Xero export page): Payroll setup, checking the hours, one click that approves, locks and sends, somebody's own hours, a refusal with Retry. The real database decides; the Xero function is played by this test (nothing goes to Xero).
/** Nothing scrolls sideways: the page and an open drawer, on a phone, and on the desktop test also at 768, 1366 and 1920 wide. */
const fitsAll = async (page: Page, size: { width: number; height: number }, what: string) => {
  for (const width of size.width < 500 ? [size.width] : [768, 1366, 1920, size.width]) {
    if (page.viewportSize()?.width !== width) await page.setViewportSize({ width, height: size.height });
    const over = await page.evaluate(() => [document.documentElement, ...[...document.querySelectorAll<HTMLElement>("[role=dialog], [role=dialog] *")].filter((e) => e.clientHeight > 300 && /auto|scroll/.test(getComputedStyle(e).overflowY))].map((e) => e.scrollWidth - e.clientWidth).reduce((a, b) => Math.max(a, b), 0));
    expect(over, `${what} fits ${width} wide`).toBeLessThanOrEqual(1);
    // the page hides what is too wide, so nothing scrolls: every button, box and value must end on the screen (a row that slides by itself may go on)
    const cut = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main :is(button, a, input, textarea, dd, h2), [role=dialog] :is(button, a, input, textarea, dd, h2)")].filter((e) => { const b = e.getBoundingClientRect(); if (b.width < 2 || b.height < 2 || !e.checkVisibility({ visibilityProperty: true }) || b.right <= document.documentElement.clientWidth + 1) return false; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return false; return true; }).map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 40) || e.dataset.testid || e.tagName));
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="steps"] [aria-current="step"] .truncate')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)), `${what}: the open step shows its whole name at ${width} wide`).toEqual([]);
    await expect.poll(cut, { message: `${what}: cut off at ${width} wide`, timeout: 3000 }).toEqual([]); // a drawer slides in first
  }
};
/** A picture of the whole page, or of the screen while a drawer is open (a full-page picture moves the drawer). */
const takeShot = async (page: Page, path: string) => { const drawer = (await page.getByRole("dialog").count()) > 0; await page.waitForTimeout(drawer ? 450 : 0); await page.screenshot({ path, fullPage: !drawer }); };
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Payroll page (${label}): setup, a problem put right, approve and send in one click, own hours by another Admin, Retry, the pay run until it is posted`, async ({ page }) => {
    test.setTimeout(420_000);
    const tag = `${label === "phone" ? "P" : "D"}${RUN.toString(36)}`, org = `Demo Company ${tag}`;
    const ids = Object.fromEntries(["Ann", "Ben", "Cat", "Dan", "Twin", "Twin2", "Sal", "Lou", "Own"].map((n) => [n, randomUUID()])) as Record<string, string>, mail = (n: string) => `zx.${n.toLowerCase()}.${tag.toLowerCase()}@example.test`;
    const sid = randomUUID(), pid = randomUUID(), start = sql("select (date_trunc('week', hr.local_date(now())) - interval '28 days')::date"), full = ["Ben", "Cat"], other = await createAdmin(`hrms-payroll-${label}`);
    const free = sql(`select coalesce(string_agg((d::date - date '${start}')::text, ','), '') from generate_series(date '${start}', date '${start}' + 11, interval '1 day') d where hr.is_public_holiday(d::date)`).split(",").filter(Boolean).map(Number), work = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].filter((n) => !free.includes(n)), paid = `${(work.length + free.length) * 8}.00 h`;
    const person = (n: string) => `insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values ('${ids[n]}', '${n.replace("2", "")}', 'Zx${tag}', '${mail(n)}', ${full.includes(n) ? `'+614${String(RUN).slice(-6)}${full.indexOf(n)}${label === "phone" ? 1 : 0}'` : "null"}, 'active', ${full.includes(n) ? "'1991-02-03'" : "null"}, ${full.includes(n) ? "'7 Lab St', 'Carlton', 'VIC', '3053', 'Australia'" : "'', '', '', '', ''"});
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${ids[n]}', '${full.includes(n) ? "Trainer" : ""}', 'full_time', ${full.includes(n) ? "'2026-01-05'" : "null"});`;
    sql(`set session_replication_role = replica; ${Object.keys(ids).map(person).join("\n")}
      insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Xero ${tag}', 'fortnightly', '${start}');
      insert into hr.pay_periods(id, schedule_id, start_date, end_date, pay_date, status) values ('${pid}', '${sid}', '${start}', date '${start}' + 13, date '${start}' + 16, 'open'), (gen_random_uuid(), '${sid}', date '${start}' + 28, date '${start}' + 41, date '${start}' + 44, 'open');
      update hr.staff_profiles set auth_user_id = null where auth_user_id = '${admin.id}' and first_name = 'Own' and id <> '${ids.Own}';
      update hr.staff_profiles set auth_user_id = '${admin.id}' where id = '${ids.Own}';
      ${["Ann", "Ben", "Cat", "Sal", "Lou", "Own"].map((n) => `insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${ids[n]}', '${sid}', '${n === "Sal" ? "salary" : "hourly"}', 40, 40); update hr.employment set joining_date = '2026-01-05' where profile_id = '${ids[n]}' and '${n}' <> 'Ann';
        insert into hr.time_events(profile_id, kind, at, source, recorded_by) select '${ids[n]}', k.kind, (date '${start}' + d + k.t::time) at time zone public.institution_tz(), 'web', '${ids[n]}' from unnest(array[${n === "Sal" ? "" : work.join(",")}]::int[]) d, (values ('punch_in', '08:00'), ('punch_out', '16:00')) k(kind, t) where not ('${n}' = 'Lou' and d = ${work[3]} and k.kind = 'punch_out') order by d, k.t;`).join("\n")}
      insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by) values ('${pid}', '${ids.Ann}', 'approved', '${admin.id}');
      insert into hr.leave_requests(profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, created_by) select '${ids.Sal}', id, date '${start}' + 10, date '${start}' + 11, 'hours', 16, 16, 'approved', '${admin.id}' from hr.leave_types where code = 'annual';
      ${bankAndTax(ids.Cat)}
      insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero');`);
    const before = sql("select status from public.integration_connections where connector_id = 'xero' limit 1"); sql("set session_replication_role = replica; update public.integration_connections set status = 'connected' where connector_id = 'xero'");
    const json = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`, ask = (q: string) => JSON.parse(sql(`select (${q})::text`)) as Record<string, unknown>;
    const inXero = [{ id: `A${tag}`, firstName: "Ann", lastName: `Zx${tag}`, email: mail("Ann"), status: "ACTIVE", payrollCalendarId: "CAL" }, { id: `B${tag}`, firstName: "Ben", lastName: `Zx${tag}`, email: `other.${mail("Ben")}`, status: "ACTIVE", payrollCalendarId: "CAL" },
      { id: `T${tag}`, firstName: "Twin", lastName: `Zx${tag}`, email: mail("Twin"), status: "ACTIVE", payrollCalendarId: "CAL" }, ...["Sal", "Lou", "Own"].map((n) => ({ id: `${n}${tag}`, firstName: n, lastName: `Zx${tag}`, email: mail(n), status: "ACTIVE", payrollCalendarId: "CAL" }))];
    const calendars = [{ id: "OLD", name: "Weekly old", type: "WEEKLY", startDate: sql(`select date '${start}' + 3`) }]; let run: { id: string; status: "DRAFT" | "POSTED" } | null = null, mayRun = false; let runs = 0, canAdd = false, tenant = `T-${tag}`, refuseBen = true; const asked: Record<string, unknown>[] = [];
    let pays0: "" | "nobody" | "zero" = "", fine = false;
    const store = () => ask(`public.hr_xero_sync_store(${json({ tenantId: tenant, tenantName: tenant === `T-${tag}` ? org : `Other ${tag}`, isDemo: true, canAdd, organisations: [{ id: tenant, name: org }], employees: inXero, rates: [{ id: "ORD", name: "Ordinary Hours", type: "ORDINARYTIMEEARNINGS", rateType: "RATEPERUNIT" }, { id: "OT", name: "Overtime Hours", type: "OVERTIMEEARNINGS", rateType: "MULTIPLE" }],
      calendars, leaveTypes: [{ id: "LT-A", name: "Annual Leave Pay", isPaid: true, units: "Hours" }], access: ["payroll.employees", "payroll.settings", "payroll.timesheets", "payroll.payruns", "payroll.payslip.read"] })})`);
    await page.route("**/functions/v1/xero-push*", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
      const b = route.request().postDataJSON() as Record<string, unknown> & { profileIds?: string[]; fields?: string[] }; asked.push(b);
      const answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
      if (b.action === "sync") {
        const r = store();
        sql(`select public.hr_xero_details_store(${json([{ id: `A${tag}`, status: "ACTIVE", payrollCalendarId: "CAL", details: { firstName: "Ann", lastName: `Zx${tag}`, email: mail("Ann"), dateOfBirth: "1988-07-06", jobTitle: "Officer", startDate: "2025-03-04", phone: "", address: {}, ordinaryRateId: "ORD" } }, ...inXero.filter((q) => !/^[AN]/.test(q.id)).map((q) => ({ id: q.id, status: "ACTIVE", payrollCalendarId: "CAL", details: { ordinaryRateId: "ORD" } }))])})`);
        return answer({ ok: true, tenantName: org, ...r });
      }
      if (b.action === "add") return answer({ ok: true, results: b.profileIds!.map((id) => { const c = ask(`public.hr_xero_add_claim('${id}', '${tenant}', null, ${!!b.taxFileNumber})`); if (c.outcome !== "send") return c; sql(`select public.hr_xero_add_finish('${id}', '${tenant}', 'N${id.slice(0, 8)}', ${asXero(id, b.taxFileNumber ? "number" : "")}, null, ${!!b.taxFileNumber}); update hr.xero_employees set payroll_calendar_id = 'CAL' where xero_employee_id = 'N${id.slice(0, 8)}'`); /* read back, as the function does */ inXero.push({ id: `N${id.slice(0, 8)}`, firstName: "Cat", lastName: `Zx${tag}`, email: mail("Cat"), status: "ACTIVE", payrollCalendarId: "CAL" }); return { profileId: id, name: c.name, outcome: "added", reason: "Added to Xero and matched." }; }) });
      if (b.action === "update") { sql(`select public.hr_xero_update_finish('${b.profileId}', array[${b.fields!.map((f) => `'${f}'`).join(",")}], ${asXero(b.profileId as string)}, null)`); return answer({ ok: true, updated: b.fields!.length }); }
      if (b.action === "calendar") { calendars.push({ id: "CAL", name: "Skyline fortnight", type: "FORTNIGHTLY", startDate: start }); store(); sql(`select public.hr_xero_calendar_made('${b.scheduleId}', 'CAL')`); return answer({ ok: true, name: "Skyline fortnight" }); }
      const client = who === admin.email ? adminClient : otherClient, hours = async () => (await client.rpc("hr_xero_hours", { p_period: b.periodId })).data as unknown;
      if (b.action === "preview") return answer({ ok: true, hours: await hours() });
      // the pay run: the amounts are this test's, what is kept and shown of the period is real
      if (b.action === "payrun") {
        if (!mayRun) return answer({ error: "Reconnect Xero once to use this (Integrations › Connections › Xero).", code: "reconnect" }, 409);
        if (b.prepare && !run) { const c = ask(`public.hr_xero_pay_run_claim('${b.periodId}', '${tenant}', null)`); if (c.error) return answer({ error: c.error }, 409); run = { id: `PR${++runs}`, status: "DRAFT" }; }
        sql(`select public.hr_xero_pay_run_seen('${b.periodId}', '${tenant}', '${run?.id ?? ""}', '${run?.status ?? ""}', ${run ? `date '${start}' + 16` : "null"}, now(), null)`); const h = (await hours()) as { staff: { profileId: string; name: string; state: string }[] };
        if (!run) return answer({ ok: true, run: null, fresh: true, hours: h });
        // as the real Demo Company did: a draft with everybody listed and nobody included; or included with no pay
        const done = h.staff.filter((p) => p.state === "done"); if (pays0) return answer({ ok: true, run: { status: run.status, payDate: null, totals: { gross: 0, tax: 0, super: 0, net: 0 } }, people: pays0 === "nobody" ? [] : done.map((p) => ({ payslipId: `P${p.profileId}`, xeroEmployeeId: p.profileId, profileId: p.profileId, name: p.name, gross: 0, tax: 0, super: 0, net: 0, warnings: ["The pay is zero"] })), missing: pays0 === "nobody" ? done.map((p) => ({ profileId: p.profileId, name: p.name })) : [], comparedWith: null, fresh: true, hours: h });
        const people = done.map((p) => ({ payslipId: `P${p.profileId}`, xeroEmployeeId: p.profileId, profileId: p.profileId, name: p.name, gross: 3200, tax: 640, super: p.profileId === ids.Lou && !fine ? 0 : 384, net: 2560, warnings: p.profileId === ids.Lou && !fine ? ["Super is missing"] : [] }));
        return answer({ ok: true, run: { status: run.status, payDate: sql(`select date '${start}' + 16`), totals: { gross: 3200 * people.length, tax: 640 * people.length, super: 384 * (people.length - 1), net: 2560 * people.length } }, people, missing: [], comparedWith: null, fresh: true, hours: h });
      }
      if (b.action === "payslips") return answer({ ok: true, fresh: true, slips: (b.payslipIds as string[]).map((x) => ({ payslipId: x, hours: x === `P${ids.Ben}` && !fine ? 72 : x === `P${ids.Sal}` ? 16 : 80, skyline: x === `P${ids.Sal}` ? 16 : 80, differs: x === `P${ids.Ben}` && !fine })) });
      // approving and locking is the real one, as the signed-in Admin
      if (b.confirmDemo) sql(`select public.hr_xero_demo_ok(array[${b.profileIds!.map((x) => `'${x}'`).join(",")}]::uuid[], '${admin.id}')`);
      const begin = await client.rpc("hr_payroll_start", { p_period: b.periodId }); if (begin.error) return answer({ error: begin.error.message }, 409);
      const claim = ask(`public.hr_xero_timesheets_claim('${b.periodId}', array[${b.profileIds!.map((x) => `'${x}'`).join(",")}]::uuid[], '${tenant}', null)`) as { error?: string; take?: { profileId: string; send: boolean; leave: { requestId: string }[] }[] };
      if (claim.error) return answer({ error: claim.error }, 409);
      const results = claim.take!.flatMap<unknown>((x) => (refuseBen && x.profileId === ids.Ben ? [{ profileId: x.profileId, status: "failed", error: "Xero did not accept it." }] : [...(x.send ? [{ profileId: x.profileId, status: "approved", timesheetId: `S${x.profileId.slice(0, 8)}`, timesheet: {} }] : []), ...x.leave.map((l) => ({ profileId: x.profileId, requestId: l.requestId, status: "approved", applicationId: `L${l.requestId.slice(0, 8)}` }))]));
      const done = ask(`public.hr_xero_timesheets_done('${b.periodId}', '${tenant}', ${json(results)}, null)`);
      return answer({ ok: true, sent: done.sent, failed: done.failed, ...(begin.data as object), more: false, hours: await hours() });
    });
    let who = admin.email; const otherClient = await signedInClient(other.email);
    const status = (n: string) => page.getByTestId(`xero-status-${ids[n]}`), details = async (n: string) => { const box = page.getByTestId(`xero-details-${ids[n]}`); if (!(await box.count())) await page.getByTestId(`xero-more-${ids[n]}`).click(); await expect(box).toBeVisible(); return box; }, shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/pay-${name}-${label}.png`); }, fits = (what: string) => fitsAll(page, size, what);
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto(`/admin/staff/payroll?period=${pid}`);
    // Xero is read by itself; what is not set up yet greys step 2 out and says so
    await expect(page.getByTestId("xero-demo-notice")).toBeVisible(); await expect(page.getByTestId("step-send")).toHaveAttribute("data-open", "false"); await expect(page.getByTestId("step-send-why")).not.toBeEmpty(); await fits("the page before setup"); await page.getByTestId("step-setup").click();
    await expect(page.getByTestId("payroll-setup")).toBeVisible(); await expect(page.getByTestId("xero-organisation")).toHaveText(org);
    // who is who
    const part = (k: string) => page.getByTestId(`setup-${k}`); await expect(part("connection"), "adding needs a new sign-in").toHaveAttribute("data-done", "false"); await expect(part("items-left")).toContainText("left"); await expect(part("staff")).toHaveAttribute("data-done", "false");
    // one line per person: one status, one button, and what is left only on a click
    await expect(status("Ben")).toHaveText("Suggested match"); await expect(status("Cat")).toHaveText("1 detail left"); await expect(status("Dan")).toContainText("details left"); await expect(part("staff")).not.toContainText("Date of birth"); expect(await (await details("Dan")).innerText()).toMatch(/Date of birth/); expect((await part("staff").innerText()).split("Date of birth").length - 1, "listed once").toBe(1); await page.getByTestId(`xero-more-${ids.Dan}`).click(); await expect(page.getByTestId(`xero-details-${ids.Dan}`)).toHaveCount(0); await expect(status("Twin")).toHaveText("Choose the match"); await expect(status("Twin2")).toHaveText("Choose the match");
    const line = (n: string) => page.getByTestId(`xero-person-${ids[n]}`); await page.getByTestId("setup-search").fill(mail("Ben")); await expect(line("Ben")).toBeVisible(); await expect(line("Dan")).toHaveCount(0); await page.getByTestId("setup-search").fill(""); await page.getByTestId("setup-show-ready").click(); await expect(line("Dan")).toHaveCount(0); await page.getByTestId("setup-show-left").click(); await expect(line("Dan")).toBeVisible(); await page.getByTestId("setup-show-all").click();
    await page.getByTestId(`xero-confirm-${ids.Ben}`).click(); await expect(page.getByTestId(`xero-confirm-${ids.Ben}`)).toHaveCount(0); expect(sql(`select matched_by from hr.xero_employee_links where profile_id = '${ids.Ben}'`)).toBe("manual");
    await fits("the staff list"); await shot("list");
    // the read-only sign-in: reading works, adding asks for a new sign-in
    await expect(page.getByTestId("xero-sign-in")).toContainText("Sign in to Xero again to allow adding employees"); await expect(await details("Cat")).toContainText("Tax file number"); await expect(page.getByTestId(`xero-details-${ids.Cat}`)).not.toContainText("Not in Xero yet");
    canAdd = true; await page.getByTestId("xero-read").click(); await expect(page.getByTestId("xero-sign-in")).toHaveCount(0);
    for (const [field, value] of [["xero-ordinary", "ORD"], ["xero-overtime", "OT"]]) { await choose(page.getByTestId(field), value); await expect(selectOf(page.getByTestId(field))).toHaveValue(value); }
    // an item used in the other list is shown greyed out, and somebody else's Xero employee is asked about first
    const taken = selectOf(page.getByTestId("xero-overtime")).locator('option[value="ORD"]'); await expect(taken).toHaveText("Ordinary Hours (used for ordinary hours)"); await expect(taken).toHaveJSProperty("disabled", true); await expect(selectOf(page.getByTestId("xero-ordinary")).locator('option[value="OT"]')).toHaveText("Overtime Hours (used for overtime)");
    await details("Dan"); await choose(page.getByTestId(`xero-map-${ids.Dan}`), `T${tag}`); const same = page.getByRole("dialog", { name: "Is this the same person?" }); await expect(same).toContainText(mail("Dan")); await expect(same).toContainText(mail("Twin")); await same.getByRole("button", { name: "Cancel" }).click(); await expect(same).toHaveCount(0); expect(sql(`select count(*) from hr.xero_employee_links where profile_id = '${ids.Dan}'`)).toBe("0");
    // no calendar in Xero has these dates: it is created there; a leave type is confirmed
    await expect(page.getByTestId(`setup-schedule-${sid}`)).toContainText("No calendar in Xero has these dates."); await page.getByTestId(`setup-calendar-create-${sid}`).click(); await expect(selectOf(page.getByTestId(`setup-calendar-${sid}`))).toHaveValue("CAL"); await expect(page.getByTestId("leave-xero-match")).toContainText("Annual"); await expect(page.getByTestId("leave-xero-match")).toContainText("Needs a paid leave type in Xero"); await expect(selectOf(page.getByTestId("leave-xero-unpaid")).locator('option[value="LT-A"]'), "unpaid leave is not offered a paid type").toHaveCount(0); await page.getByTestId("leave-xero-confirm-annual").click(); await expect(selectOf(page.getByTestId("leave-xero-annual"))).toHaveValue("LT-A"); await fits("Payroll setup"); await shot("setup");
    // PAYROLL-LIVE-TEST: the calendar of one pay schedule is not suggested for another one with the same dates
    const twin = randomUUID(); sql(`set session_replication_role = replica; insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${twin}', 'E2E Twin ${tag}', 'fortnightly', '${start}'); insert into hr.pay_periods(schedule_id, start_date, end_date, pay_date, status) select '${twin}', start_date, end_date, pay_date, status from hr.pay_periods where schedule_id = '${sid}'`);
    await page.getByTestId("xero-read").click(); await expect(page.getByTestId(`setup-schedule-${twin}`)).toContainText("has these dates and is used by"); await expect(page.getByTestId(`setup-calendar-confirm-${twin}`)).toHaveCount(0); sql(`set session_replication_role = replica; update hr.pay_schedules set is_active = false where id = '${twin}'`);
    // one Payroll form: blanks filled from Xero, somebody added, a change sent
    const form = page.getByTestId("payroll-form"), open = async (n: string) => { await page.getByTestId(`xero-payroll-${ids[n]}`).click(); await expect(form).toBeVisible(); }, saveIt = async () => { await page.getByTestId("xero-demo-tick").check(); await page.getByTestId("payroll-save").click(); };
    await open("Ann"); await expect(page.getByTestId("payroll-dateOfBirth")).toBeVisible(); await expect(page.getByTestId("payroll-dateOfBirth")).toHaveValue("1988-07-06"); await expect(page.getByTestId("payroll-jobTitle-value")).toHaveText("Officer"); await form.getByTestId("steps").getByRole("button").nth(3).click(); await page.getByTestId("payroll-save").click(); await expect(form).toHaveCount(0);
    await expect.poll(() => sql(`select p.date_of_birth || ' ' || e.job_title || ' ' || coalesce(e.joining_date::text, 'blank') from hr.staff_profiles p join hr.employment e on e.profile_id = p.id where p.id = '${ids.Ann}'`)).toBe("1988-07-06 Officer 2025-03-04");
    await open("Cat"); await expect(page.getByTestId("payroll-step-3")).toBeVisible(); await form.getByTestId("steps").getByRole("button").nth(3).click(); await expect(page.getByTestId("payroll-step-4")).toBeVisible(); await expect(page.getByTestId("payroll-changes")).toContainText("Not added yet."); await expect(page.getByTestId("payroll-changes")).toContainText("1 detail left"); await expect(page.getByTestId("payroll-changes")).toContainText("Tax file number"); await page.getByTestId("tfn-input").fill("123456782"); await expect(page.getByTestId("payroll-changes")).toContainText("is added with everything"); await saveIt(); await expect(page.getByTestId("payroll-added")).toContainText("Added to Xero and matched."); await page.getByTestId("payroll-close").click(); await expect(status("Cat")).toHaveText("Ready"); expect(asked.filter((q) => q.action === "add").map((q) => q.profileIds)).toEqual([[ids.Cat]]);
    sql(`update hr.employment set job_title = 'Senior trainer' where profile_id = '${ids.Cat}'`); await page.getByTestId("xero-read").click(); await expect(status("Cat")).toContainText("Different in Xero"); await open("Cat"); await expect(page.getByTestId("payroll-step-3")).toBeVisible(); await form.getByTestId("steps").getByRole("button").nth(3).click(); await expect(page.getByTestId("payroll-step-4")).toBeVisible(); await expect(page.getByTestId("payroll-changes")).toHaveText("Job title"); await saveIt(); await expect(form).toHaveCount(0); await expect(status("Cat")).toHaveText("Ready");
    await page.getByTestId("payroll-setup").getByRole("button", { name: /^Close/ }).first().click(); await expect(page.getByTestId("payroll-setup")).toHaveCount(0);
    // step 1: problems first, and the fix in a drawer
    const state = (n: string) => page.getByTestId(`pay-state-${ids[n]}`); await expect(state("Ann")).toContainText("Ready"); await expect(state("Own")).toContainText("Your own hours wait for another Admin"); await expect(state("Sal")).toContainText("Ready"); await expect(state("Lou")).toContainText("Needs a look"); await expect(page.locator("[data-testid^='pay-row-']").first()).toHaveAttribute("data-testid", `pay-row-${ids.Lou}`);
    await expect(page.getByTestId("step-hours")).toHaveAttribute("data-mode", "now"); await expect(page.getByTestId("step-finish")).toHaveAttribute("data-mode", "next"); await expect(page.getByTestId("payroll-no-schedule"), "a quiet line until it is opened").toBeHidden(); await page.getByTestId("payroll-know").locator("summary").first().click(); await expect(page.getByTestId("payroll-no-schedule")).toBeVisible(); await expect(page.getByTestId("payroll-no-schedule")).toContainText("Dan"); await expect(page.getByTestId("payroll-send")).toBeDisabled(); await expect(page.getByTestId("step-send-why")).toContainText(`Lou Zx${tag} needs a look in step 1 first.`); await expect(page.getByTestId("step-check-why")).toHaveText("Opens when everybody is in Xero."); await fits("the page"); await shot("hours");
    const missed = sql(`select date '${start}' + ${work[3]}`); await page.getByTestId(`pay-fix-${ids.Lou}`).click(); await page.getByTestId(`fix-${missed}`).locator("input[type=time]").last().fill("16:00"); await page.getByTestId(`fix-${missed}-reason`).fill("Forgot to punch out"); await fits("the hours of a person"); await page.getByTestId(`timesheet-fix-${ids.Lou}`).click(); const hoursStep = page.getByTestId("step-hours"), showHours = async () => { await expect(hoursStep).toHaveAttribute("data-mode", "done"); if (!(await hoursStep.getByTestId(`pay-row-${ids.Ann}`).count())) await page.getByTestId("step-hours-toggle").click(); };
    await expect(page.getByTestId("step-hours-line")).toContainText("6 people"); await expect(page.getByTestId("step-send")).toHaveAttribute("data-mode", "now"); await fits("ready to send"); await shot("send"); await showHours(); await expect(state("Lou")).toContainText("Ready");
    // one person: the hours of each day and the leave
    await page.getByTestId(`pay-open-${ids.Sal}`).click(); await expect(page.getByTestId("person-pay-leave")).toContainText("16.00 h"); await expect(page.getByTestId("person-pay")).toContainText("no timesheet"); await fits("the person"); await shot("person"); await page.getByTestId("person-pay").getByRole("button", { name: /^Close/ }).first().click();
    // step 2: a summary first, then one click approves, locks and sends
    const send = page.getByTestId("payroll-send-drawer"); await page.getByTestId("payroll-send").click(); await expect(send.getByTestId("payroll-send-total")).toContainText("5 people"); await expect(send.getByTestId("payroll-send-total")).toContainText("1 on leave"); await expect(send.getByTestId(`payroll-going-${ids.Ann}`)).toContainText(paid);
    await expect(send.getByTestId("payroll-send-own")).toContainText("Own"); await expect(send.getByTestId("payroll-send-mine")).toContainText("Ann"); await expect(send.getByTestId("payroll-send-super")).toContainText("Cat"); await expect(send.getByTestId(`payroll-going-${ids.Own}`)).toHaveCount(0); expect(sql(`select status from hr.pay_periods where id = '${pid}'`)).toBe("open");
    await expect(send.getByTestId("payroll-send-now")).toBeDisabled(); await fits("the summary"); await shot("summary"); await send.getByTestId("xero-demo-tick").check(); await send.getByTestId("payroll-send-now").dblclick(); await expect(send).toHaveCount(0); await expect(page.getByTestId("payroll-notice")).toContainText("4 people sent and approved in Xero. 1 person not sent"); expect(asked.filter((q) => q.action === "push")).toHaveLength(1);
    await expect(state("Ann")).toContainText("In Xero"); await expect(state("Sal")).toContainText("In Xero"); await expect(state("Ben")).toContainText("Xero did not accept it."); await expect(page.getByTestId("payroll-period-status")).toHaveAttribute("data-status", "locked"); await fits("after sending"); await shot("refused"); refuseBen = false;
    expect(sql(`select (select count(*) from hr.timesheet_approvals where period_id = '${pid}' and status = 'approved') || ' ' || (select count(*) from hr.timesheet_approvals where period_id = '${pid}' and profile_id = '${ids.Own}')`)).toBe("5 0");
    // Retry sends only the one that failed, and the Demo Company box is not asked twice
    await expect(page.getByTestId("payroll-send")).toHaveText("Retry not sent (1)"); await page.getByTestId("payroll-send").click(); await expect(send.getByTestId(`payroll-going-${ids.Ann}`)).toHaveCount(0); await expect(send.getByTestId("xero-demo-tick")).toHaveCount(0); await send.getByTestId("payroll-send-now").click(); await expect(state("Ben")).toContainText("In Xero"); await expect(page.getByTestId("step-send-why")).toContainText("Your own hours wait for another Admin.");
    await expect(page.getByTestId("step-finish")).toHaveAttribute("data-open", "false"); expect(sql(`select count(*) || ' ' || count(distinct profile_id) from hr.xero_timesheets where period_id = '${pid}'`)).toBe("4 4");
    // the other Admin sends the rest; then the last two steps open
    who = other.email; await signOutEverywhere(page); await signInAsAdmin(page, other.email); await page.goto(`/admin/staff/payroll?period=${pid}`); await showHours(); await expect(state("Own")).toContainText("Ready"); await page.getByTestId("payroll-send").click(); await expect(send.getByTestId("payroll-send-total")).toContainText("1 person"); await send.getByTestId("xero-demo-tick").check(); await send.getByTestId("payroll-send-now").click(); await expect(state("Own")).toContainText("In Xero"); await expect(page.getByTestId("step-send-line")).toContainText("sent"); await expect(page.getByTestId("step-check")).toHaveAttribute("data-mode", "now");
    await expect(page.getByTestId("step-check")).toHaveAttribute("data-open", "true"); await expect(page.getByTestId("open-xero")).toHaveAttribute("href", "https://go.xero.com/"); await expect(page.getByTestId("payroll-send")).toHaveCount(0); await fits("the finished page"); await shot("done");
    // step 3: not reconnected yet, then the draft is made once, and what needs a second look comes first
    await expect(page.getByTestId("payrun-reconnect")).toContainText("Reconnect Xero once to use this"); await fits("not reconnected"); await shot("reconnect"); mayRun = true; await page.reload(); await page.getByTestId("payrun-prepare").dblclick();
    const slip = (n: string) => page.getByTestId(`payrun-row-${ids[n]}`), pays = () => asked.filter((q) => q.action === "payrun" && q.prepare).length; await expect(page.getByTestId("payrun-totals")).toContainText("$19,200.00"); await expect(page.getByTestId("payrun-look")).toContainText("2 people need a second look."); expect(pays()).toBe(1);
    await expect(slip("Ben")).toContainText(words("Hours differ: Skyline has 80.00 h")); await expect(slip("Lou")).toContainText("Super is missing"); await expect(slip("Ann")).toContainText("$2,560.00"); await expect(slip("Sal")).toContainText("Salary, 16.00 h leave"); await expect(page.locator("[data-testid^='payrun-row-']").first()).toHaveAttribute("data-testid", new RegExp(`${ids.Ben}|${ids.Lou}`)); await expect(page.getByTestId("payrun-lock")).toContainText("Xero locks the bank, tax and pay details"); await fits("the pay run"); await shot("payrun");
    expect(sql(`select status || ' ' || pay_run_id || ' ' || (x::text ~ '3200|2560') from hr.xero_pay_runs x where period_id = '${pid}'`), "no amount is kept").toBe("draft PR1 false");
    // an empty or $0.00 pay run is never ready to post, and says what to do; a second look is not ready either
    const finish = page.getByTestId("step-finish"), nil = page.getByTestId("payrun-empty"); await expect(finish).not.toContainText("Ready to post"); pays0 = "nobody"; await page.reload(); await expect(nil).toContainText("This pay run is empty. Nobody would be paid. Do not post it."); await expect(nil).toContainText(`Missing: `); await expect(nil).toContainText(`Ann Zx${tag}`); await expect(page.getByTestId("payrun-look")).toHaveCount(0);
    await expect(finish).toHaveAttribute("data-open", "false"); await expect(finish).toContainText("Not ready to post: the pay run in Xero is empty."); await expect(finish).not.toContainText("Post it."); await fits("an empty pay run"); await shot("empty");
    pays0 = "zero"; await page.reload(); await expect(nil).toContainText("This pay run is $0.00."); await expect(slip("Ann")).toContainText("The pay is zero"); await expect(finish).toHaveAttribute("data-open", "false");
    pays0 = ""; fine = true; await page.reload(); await expect(finish).toHaveAttribute("data-mode", "next"); await page.getByTestId("payroll-looked").click(); await expect(finish.getByText("Ready to post", { exact: true })).toBeVisible(); await expect(nil).toHaveCount(0); await expect(finish).toContainText("Post it."); await expect(finish).toContainText("Report it to the ATO"); await fits("finish in Xero"); await shot("finish"); await page.getByTestId("step-check-toggle").click(); await expect(page.getByTestId("payrun-totals")).toBeVisible(); fine = false;
    // details that changed after the draft: delete it in Xero and prepare it again
    sql(`insert into hr.staff_audit(profile_id, action, detail, actor_kind) values ('${ids.Cat}', 'xero_employee_updated', '{}', 'admin'), ('${ids.Ann}', 'xero_employee_updated', '{}', 'admin')`); await page.reload(); await expect(page.getByTestId("payrun-changed")).toContainText(`Ann Zx${tag} (details)`); await expect(page.getByTestId("payrun-changed")).toContainText("Delete the draft pay run in Xero"); await fits("changed since"); await shot("changed");
    run = null; await page.reload(); await page.getByTestId("payrun-prepare").click(); await expect(page.getByTestId("payrun-totals")).toBeVisible(); await expect(page.getByTestId("payrun-changed")).toHaveCount(0); expect(pays()).toBe(2);
    // step 4: payroll posts it in Xero, and the page says so
    await expect(page.getByTestId("step-finish-why")).toHaveText("Look at what is listed in step 3 first."); run = { id: "PR2", status: "POSTED" }; await page.reload(); await expect(page.getByTestId("payroll-posted")).toContainText("Pay run posted on"); await expect(page.getByTestId("payroll-period-status")).toContainText("Pay run posted"); await expect(page.getByTestId("payrun-prepare")).toHaveCount(0); await expect(page.getByTestId("open-xero")).toHaveCount(0); await fits("posted"); await shot("posted");
    const locked = await otherClient.rpc("hr_admin_period_set_status", { p_period: pid, p_status: "open" }); expect(locked.error?.message).toBe("The pay run of this period is posted in Xero. The period cannot be unlocked.");
    // PAYROLL-LIVE-TEST: no screen offers Unlock then; both say why
    const why = "The pay run of this period is posted in Xero. The period cannot be unlocked."; await page.goto(`/admin/staff/attendance?tab=hours&period=${pid}`); await expect(page.getByTestId("period-no-unlock")).toHaveText(why); await page.getByRole("button", { name: "More for this period" }).click(); await expect(page.getByTestId("pay-schedule-link")).toBeVisible(); await expect(page.getByTestId("timesheet-unlock")).toHaveCount(0); await fits("the hours of a posted period"); await shot("no-unlock");
    await page.goto("/admin/settings/attendance?tab=pay"); await expect(page.getByTestId(`period-no-unlock-${pid}`)).toHaveText(why); await expect(page.getByTestId(`period-unlock-${pid}`)).toHaveCount(0); await fits("the pay schedule"); await page.goto(`/admin/staff/payroll?period=${pid}`);
    expect(sql(`select string_agg(distinct status, ',') || ' ' || count(*) || ' ' || (select status from hr.pay_periods where id = '${pid}') || ' ' || (select count(*) from hr.xero_leave_sent where profile_id = '${ids.Sal}') from hr.xero_timesheets where period_id = '${pid}'`), "a demo company leaves the period open for the real one").toMatch(/ 5 locked 1$/);
    // another organisation: nothing carries over
    tenant = `U-${tag}`; inXero.length = 0; await page.getByTestId("payroll-setup-open").click(); await page.getByTestId("xero-read").click(); await expect(page.getByTestId("xero-org-change")).toContainText(`it was ${org}`); await expect(selectOf(page.getByTestId("xero-ordinary"))).toHaveValue(""); expect(sql(`select count(*) from hr.xero_employee_links where profile_id = '${ids.Cat}'`)).toBe("0");
    await page.getByTestId("payroll-setup").getByRole("button", { name: /^Close/ }).first().click(); await page.getByTestId("xero-org-seen").click(); await expect(page.getByTestId("xero-org-change")).toHaveCount(0);
    sql(`set session_replication_role = replica; update public.integration_connections set status = '${before}' where connector_id = 'xero'; update hr.pay_schedules set is_active = false where id = '${sid}'; update hr.staff_profiles set status = 'inactive' where id in (${Object.values(ids).map((i) => `'${i}'`).join(", ")});
      update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id; delete from hr.xero_employee_links where profile_id in (${Object.values(ids).map((i) => `'${i}'`).join(", ")}); delete from hr.xero_employees where true;`);
  });
}

// PAYROLL-ONE-PLACE (owner 2026-12-29): the one Payroll form, with one Save: Skyline first, then Xero. The real database decides; the Xero function is played by this test, with made-up details only (nothing goes to Xero).
type XeroAsked = { action: string; profileId?: string; profileIds?: string[]; fields?: string[]; seen?: Record<string, string>; taxFileNumber?: string; usi?: string; abn?: string };
const jsonb = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`, askSql = (q: string) => JSON.parse(sql(`select (${q})::text`)) as Record<string, unknown>;
const FUND = { id: "F-1", name: "Made-up Super", type: "REGULATED", abn: "65714394898", usi: "STA0100AU" }, NEW_FUND = { id: "F-2", name: "Second Made-up Super", type: "REGULATED", abn: "", usi: "SEC0200AU" };
const linkXero = (tenant: string, employees: unknown[], more: Record<string, unknown> = {}) => { sql(`set session_replication_role = replica; insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero'); update public.integration_connections set status = 'connected' where connector_id = 'xero'`);
  askSql(`public.hr_xero_sync_store(${jsonb({ tenantId: tenant, tenantName: `Demo Company ${tenant}`, isDemo: true, canAdd: true, organisations: [{ id: tenant, name: "Demo" }], employees, rates: [{ id: "ORD", name: "Ordinary Hours", type: "ORDINARYTIMEEARNINGS", rateType: "RATEPERUNIT" }, { id: "TOOL", name: "Tool allowance", type: "ALLOWANCE", rateType: "FIXEDAMOUNT" }, { id: "KM", name: "Kilometres", type: "ALLOWANCE", rateType: "RATEPERUNIT" }],
    calendars: [{ id: "CAL", name: "Fortnightly", type: "FORTNIGHTLY", startDate: "2026-01-05" }], leaveTypes: [], superFunds: [FUND], deductionTypes: [{ id: "LAP", name: "Laptop repayment" }], reimbursementTypes: [], access: ["payroll.employees", "payroll.settings", "payroll.timesheets", "payroll.payruns", "payroll.payslip.read"], ...more })})`);
  sql(`update hr.xero_link set earnings_rate_id = 'ORD', payroll_calendar_id = 'CAL' where id and rto_id = '${rtoOf()}'`); };
const unlinkXero = (before: string, people: string, sid: string) => sql(`set session_replication_role = replica; update public.integration_connections set status = '${before === "none" ? "disabled" : before}' where connector_id = 'xero'; update hr.pay_schedules set is_active = false where id::text = '${sid}'; delete from hr.xero_employee_links where profile_id in (${people}); update hr.staff_profiles set status = 'inactive' where id in (${people}); update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id and rto_id = '${rtoOf()}'; delete from hr.xero_employees where rto_id = '${rtoOf()}';`);
/** PAYROLL-ADDRESS-TFN: the pretend address service. `down`: it does not answer. */
async function playAddresses(page: Page) {
  const world = { down: false, asked: [] as string[] };
  await page.route("**/functions/v1/address-search*", (route) => { if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } }); world.asked.push((route.request().postDataJSON() as { q: string }).q);
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(world.down ? { ok: false } : { ok: true, suggestions: parseGeoscapeResponse({ results: [{ formatted: "9 NEW ST, COBURG VIC 3058" }, { formatted: "UNIT 4 9 NEW ST, COBURG VIC 3058" }] }) }) }); });
  const pick = async (text: string, n: number) => { await page.getByTestId("payroll-address_search").fill(text); await page.locator("#payroll-address-street-results").getByRole("option").nth(n).click(); };
  return { world, pick };
}
/** The pretend Xero: it keeps what it was sent, field by field. */
async function playXero(page: Page, tenant: string, by: string) {
  const world = { asked: [] as XeroAsked[], refuse: "", badBank: false, gone: false }, PARTS: Record<string, string> = { tfn: "tax" };
  await page.route("**/functions/v1/xero-push*", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
    const b = route.request().postDataJSON() as XeroAsked, typed = !!b.taxFileNumber, answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
    if (b.action === "details") return answer({ ok: true });
    if (["sync", "preview"].includes(b.action) && world.gone) return answer({ error: "No Xero organisation is connected." }, 409);
    if (["sync", "preview"].includes(b.action)) return answer({ ok: true, fresh: true });
    world.asked.push(b);
    if (b.action === "funds") return answer({ ok: true, products: [{ usi: NEW_FUND.usi, abn: NEW_FUND.abn, name: NEW_FUND.name }] });
    const fund = (id: string) => { if (sql(`select super_usi from hr.staff_profiles where id = '${id}'`) === NEW_FUND.usi) sql(`select public.hr_xero_lines_store('${id}', ${jsonb({ fund: NEW_FUND })})`); };
    const own = (id: string) => sql(`select public.hr_xero_lines_store('${id}', jsonb_build_object('membershipId', 'SM', 'made', coalesce((select jsonb_agg(jsonb_build_object('kind', x->>'kind', 'id', x->>'id')) from jsonb_array_elements(hr.xero_here('${id}')->'extras') x), '[]'::jsonb)))`);
    if (b.action === "add") {
      const id = b.profileIds![0], c = askSql(`public.hr_xero_add_claim('${id}', '${tenant}', '${by}', ${typed})`); if (c.outcome !== "send") return answer({ ok: true, results: [c] });
      fund(id); sql(`select public.hr_xero_add_finish('${id}', '${tenant}', 'N${id.slice(0, 8)}', ${asXero(id, typed ? "number" : "")}${world.badBank ? ` || '{"bank":{"count":0}}'` : ""}, '${by}', ${typed})`); own(id); if (world.badBank) sql(`select public.hr_xero_update_failed('${id}', '${tenant}', array['bank'], 'Xero did not take the bank account.', '${by}')`);
      return answer({ ok: true, results: [{ profileId: id, name: c.name, outcome: "added", reason: world.badBank ? "Added to Xero and matched. Xero did not take the bank account." : "Added to Xero and matched.", ...(world.badBank ? { left: ["bank"] } : {}), checklist: [{ label: "Name", state: "arrived" }, { label: "Tax file number", state: "sent", field: "tfn" }] }] });
    }
    const id = b.profileId!, fields = `array[${b.fields!.map((x) => `'${x}'`).join(",")}]`, claim = askSql(`public.hr_xero_update_claim('${id}', '${tenant}', ${fields}, '${by}')`); if (claim.outcome !== "send") return answer({ error: claim.reason, code: claim.outcome }, 409);
    const no = (why: string, code: string, status = 409) => { sql(`select public.hr_xero_update_failed('${id}', '${tenant}', ${fields}, '${why.replace(/'/g, "''")}', '${by}')`); return answer({ error: why, code }, status); };
    const rows = (askSql(`hr.xero_person_json('${id}')`).compare as { field: string; label: string; there: string }[]), moved = rows.find((r) => b.fields!.includes(r.field) && r.field !== "tfn" && (b.seen?.[r.field] ?? "") !== r.there);
    if (moved) return no(`${moved.label} changed in Xero after you looked. Xero now: ${moved.there}. Nothing was changed in Xero.`, "changed");
    if (world.refuse) return no(world.refuse, "refused", 502);
    fund(id); const keep = [...new Set(b.fields!.map((f) => PARTS[f] ?? f))].map((k) => `'${k}', n->'${k}'`).join(", ");
    sql(`select public.hr_xero_update_finish('${id}', ${fields}, (select x.details || jsonb_build_object(${keep}) from hr.xero_employees x, (select ${asXero(id, typed ? "number" : "")} n) q where x.xero_employee_id = hr.xero_id('${id}')), '${by}', ${typed})`); own(id); return answer({ ok: true, updated: b.fields!.length });
  });
  return world;
}
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Payroll form (${label}): one Save, a refusal with Retry, changed in Xero meanwhile, super, extras, start date, switched off`, async ({ page }) => {
    test.setTimeout(240_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zp${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, id = randomUUID(), sid = randomUUID(), tenant = `P-${tag}`, xid = `X${tag}`, by = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`), before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')");
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values ('${id}', 'Pat', '${last}', 'zp.pat.${tag}@example.test', '+614${String(RUN).slice(-6)}${label === "phone" ? 81 : 80}', 'active', '1991-02-03', '7 Lab St', 'Carlton', 'VIC', '3053', 'Australia');
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${id}', 'Trainer', 'full_time', '2026-01-05'); insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Pay ${tag}', 'fortnightly', '2026-01-05'); insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${id}', '${sid}', 'hourly', 60, 38);
      insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${id}', 'punch_in', '2026-03-02 09:00 Australia/Melbourne', 'web', '${id}'), ('${id}', 'punch_out', '2026-03-02 15:00 Australia/Melbourne', 'web', '${id}'); ${bankAndTax(id)}`);
    linkXero(tenant, [{ id: xid, firstName: "Pat", lastName: last, email: `zp.pat.${tag}@example.test`, status: "ACTIVE", payrollCalendarId: "CAL" }]);
    const store = (pay: string) => sql(`select public.hr_xero_details_store(jsonb_build_array(jsonb_build_object('id', '${xid}', 'status', 'ACTIVE', 'payrollCalendarId', 'CAL', 'details', ${asXero(id)} || ${jsonb({ pay: { kind: "hourly", amount: pay, hoursWeek: "" } })})))`);
    store("50.00"); const world = await playXero(page, tenant, by), sent = () => world.asked.filter((a) => a.action !== "funds");
    const fits = (what: string) => fitsAll(page, size, what), shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/payroll-${name}-${label}.png` }); };
    const form = page.getByTestId("payroll-form"), plan = page.getByTestId("payroll-changes"), save = page.getByTestId("payroll-save"), edit = async (part: "pay" | "bank" | "tax" | "super") => { await page.getByTestId(`payroll-${part}-card-edit`).click(); await expect(plan).toBeVisible(); await expect(page.getByRole("dialog"), "a card is edited in place").toHaveCount(0); }, contact = async () => { await page.getByTestId("employee-contact-edit").click(); await expect(plan).toBeVisible(); }, tab = async (name: "details" | "pay") => { await page.getByTestId(`employee-tab-${name}`).click(); }, tick = () => page.getByTestId("xero-demo-tick").check();
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto(`/admin/staff/employees/${id}?tab=pay`);
    const home = await playAddresses(page), gone = page.getByTestId("payroll-address_search"), shown = page.getByTestId("payroll-address_picked"), saved = () => sql(`select concat_ws('|', address_street, address_line2, address_suburb, address_state, address_postcode, address_country) from hr.staff_profiles where id = '${id}'`);
    await expect(page.getByTestId("payroll-ready")).toContainText("Ready to be paid"); await expect(page.getByTestId("payroll-ready")).toContainText("Super is missing. The law requires it"); await expect(page.getByTestId("payroll-ready")).toContainText("Tax file number missing"); await expect(page.getByTestId("payroll-differs")).toContainText(words("Skyline Hourly $60.00, Xero Hourly $50.00")); await fits("the payroll card"); await shot("card");
    // one line says what Save changes in Xero; without the Demo Company tick it is saved here only
    await expect(page.getByTestId("payroll-status-pay")).toContainText("Different in Xero"); await expect(page.getByTestId("payroll-status-bank").getByRole("img", { name: "Complete" })).toBeVisible(); await expect(page.getByTestId("payroll-open"), "nothing is left, so there is no long form").toHaveCount(0);
    await edit("pay"); await expect(page.getByTestId("payroll-bsb")).toHaveCount(0); await expect(plan).toHaveText("Pay $50.00 to $60.00"); await page.getByTestId("payroll-rate").fill("65"); await expect(plan).toHaveText("Pay $50.00 to $65.00");
    await fits("the form"); await shot("form"); await save.click(); await expect(page.getByTestId("payroll-error-demo")).toContainText("Not in Xero yet. Tick this box, then press Retry."); await expect(page.getByTestId("xero-demo-tick")).toBeInViewport(); await expect(page.getByTestId("payroll-failed")).toContainText(words("Saved in Skyline. Not in Xero yet.")); await expect(save).toHaveText("Retry"); await fits("the missed tick"); await shot("no-tick"); expect(sent()).toHaveLength(0); expect(sql(`select trim_scale(rate) from hr.employee_pay where profile_id = '${id}'`)).toBe("65");
    await page.getByTestId("payroll-cancel").click(); await expect(form).toHaveCount(0);
    // HR-SCREENS-COMPACT: another card sends only its own part; the pay that differs waits for its own Save
    await edit("bank"); await expect(page.getByTestId("payroll-rate")).toHaveCount(0); await page.getByTestId("payroll-bsb").fill("062-000"); await page.getByTestId("payroll-accountNumber").fill("55667788"); await expect(plan).toHaveText("Bank account"); await fits("the bank card"); await shot("bank-edit"); await tick(); await save.click(); await expect(form).toHaveCount(0); expect(sent().at(-1)!.fields).toEqual(["bank"]); await expect(page.getByTestId("payroll-status-pay")).toContainText("Different in Xero"); await tab("details"); await fits("the details"); await shot("details");
    // PAYROLL-ADDRESS-TFN: the saved address is shown as it is and not searched; Change searches, a pick fills everything, and typing is only for when the service is down
    await contact(); await expect(shown).toContainText("7 Lab St, Carlton VIC 3053"); await expect(gone).toHaveCount(0); expect(home.world.asked).toEqual([]); await shown.getByText("Change", { exact: true }).click(); await expect(page.getByTestId("payroll-address_street")).toHaveCount(0); await page.getByRole("button", { name: "Keep the current address" }).click(); await expect(shown).toContainText("7 Lab St");
    await shown.getByText("Change", { exact: true }).click(); await gone.fill("9 New St Cob"); await expect(page.locator("#payroll-address-street-results").getByRole("option")).toHaveCount(2); await fits("the address search"); await shot("address-search"); await home.pick("9 New St Cobu", 1); await expect(shown).toContainText("Unit 4, 9 New St, Coburg VIC 3058"); await expect(plan).toContainText("ddress"); await shot("address-picked"); await tick(); await save.click(); await expect(form).toHaveCount(0); expect(saved()).toBe("9 New St|Unit 4|Coburg|VIC|3058|Australia"); expect(sent().at(-1)!.fields).toEqual(["address"]); await expect(page.getByTestId("employee-address")).toHaveText("Unit 4, 9 New St, Coburg VIC 3058");
    home.world.down = true; await contact(); await shown.getByText("Change", { exact: true }).click(); await gone.fill("5 Down St"); const typed = page.getByTestId("payroll-address_postcode"); await expect(typed).toHaveValue("3058"); await expect(page.getByTestId("payroll-address_country")).toHaveCount(0); await page.getByTestId("payroll-address_street").fill("5 Down St"); await page.getByTestId("payroll-address_line2").fill(""); await typed.fill("30"); await fits("the typed address"); await shot("address-typed"); await save.click(); await expect(form).toContainText("Enter the 4-digit postcode."); expect(saved()).toContain("9 New St"); await typed.fill("3055"); await tick(); await save.click(); await expect(form).toHaveCount(0); expect(saved()).toBe("5 Down St||Coburg|VIC|3055|Australia"); home.world.down = false; world.asked.length = 0;
    // a card is edited in place: name and date of birth, and the emergency contact with all three answers
    await page.getByTestId("employee-personal-edit").click(); await expect(page.getByTestId("payroll-firstName")).toHaveValue("Pat"); await page.getByTestId("payroll-firstName").fill(""); await page.getByTestId("payroll-save").click(); await expect(form.getByRole("alert").first()).toBeVisible(); await page.getByTestId("payroll-cancel").click(); await expect(form).toHaveCount(0);
    const em = page.getByTestId("employee-emergency"); await em.getByRole("button", { name: "Add phone" }).click(); await page.getByTestId("employee-emergency_name").fill("Em Contact"); await page.getByTestId("employee-emergency-save").click(); await expect(em).toContainText("Enter the emergency contact's phone number."); await page.locator("#employee-emergency_phone").fill("0412 345 678"); await choose(page.getByTestId("employee-emergency_relationship"), "Sister"); await fits("the emergency contact"); await page.getByTestId("employee-emergency-save").click(); await expect(page.getByTestId("employee-emergency-form")).toHaveCount(0); await expect(em).toContainText("Em Contact"); await expect(em).toContainText("Sister"); expect(sql(`select emergency_name || emergency_phone_e164 || emergency_relationship from hr.staff_profiles where id = '${id}'`)).toBe("Em Contact+61412345678Sister"); await tab("pay");
    // no reason can be chosen; what is there stays, and the number is asked for until Xero has it
    await edit("tax"); await expect(page.getByTestId("tax-tfn")).toHaveCount(0); await expect(page.getByTestId("tfn-needed")).toHaveText("Tax file number missing"); await page.getByTestId("tfn-needed").scrollIntoViewIfNeeded(); await shot("tfn-missing");
    sql(`${tfnRule(false)}`); await page.getByTestId("payroll-cancel").click(); await page.reload(); await expect(page.getByTestId("payroll-ready")).toContainText("Ready to be paid"); await expect(page.getByTestId("payroll-ready")).not.toContainText("Tax file number"); await edit("tax"); await expect(selectOf(page.getByTestId("tax-tfn")).locator("option")).toHaveText([/Leave as it is/, "They gave one", "No number: applied for", "No number: not given", "No number: under 18", "No number: pensioner"]); await shot("tfn-off"); sql(tfnRule(true)); await page.getByTestId("payroll-cancel").click(); await page.reload();
    await edit("tax"); await page.getByTestId("tfn-input").fill("123456782"); await expect(plan).toContainText("ax file number"); await tick(); await save.click(); await expect(form).toHaveCount(0); expect(sent().at(-1)!.fields).toContain("tfn"); await expect(page.getByTestId("payroll-ready")).not.toContainText("Tax file number"); await edit("tax"); await expect(page.getByTestId("tfn-known")).toContainText("Given to Xero"); await expect(page.getByTestId("tfn-input")).toHaveCount(0); await page.getByTestId("tfn-change").click(); await expect(page.getByTestId("tfn-input")).toBeVisible(); await page.getByTestId("payroll-cancel").click(); store("50.00"); await page.reload(); world.asked.length = 0;
    // refused: saved here, the reason, and one Retry
    world.refuse = "Xero did not accept the change."; await edit("pay"); await tick(); await save.click(); await expect(page.getByTestId("payroll-failed")).toContainText(words("Saved in Skyline. Not in Xero yet. Xero did not accept the change.")); await expect(save).toHaveText("Retry"); await shot("refused");
    await page.getByTestId("payroll-cancel").click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-card-pending")).toContainText("Not in Xero yet. Xero did not accept the change."); await page.goto(`/admin/staff/employees/${id}`); await expect(page.getByTestId("payroll-note")).toContainText("Xero did not accept the change."); world.refuse = "";
    await page.getByTestId("payroll-note-open").click(); await expect(page.getByTestId("payroll-step-4")).toBeVisible(); await expect(save).toHaveText("Retry"); await tick(); await save.click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-note")).toHaveCount(0); expect(sent().at(-1)!.fields).toEqual(["pay"]); expect(sent().at(-1)!.seen!.pay).toBe("Hourly $50.00");
    // Xero changed there after it was shown: nothing is sent, both are shown, and Xero's can be taken
    await page.goto(`/admin/staff/employees/${id}?tab=pay`); await edit("pay"); await page.getByTestId("payroll-rate").fill("70"); await expect(plan).toHaveText("Pay $65.00 to $70.00"); store("72.00"); await tick(); await save.click(); await expect(page.getByTestId("payroll-failed")).toContainText("Pay changed in Xero after you looked. Xero now: Hourly $72.00.");
    await expect(page.getByTestId("payroll-xero-pay")).toContainText("Xero now: Hourly $72.00"); await page.getByTestId("payroll-take-pay").click(); await expect(page.getByTestId("payroll-rate")).toHaveValue("72.00"); await expect(plan).toHaveText("Nothing changes in Xero."); await save.click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-now-pay")).toContainText("$72.00");
    // super: a fund found by its USI, and a regular extra
    await edit("super"); await choose(page.getByTestId("payroll-super-choice"), "own"); await page.getByTestId("payroll-super-term").fill("sec0200au"); await page.getByTestId("payroll-super-find").click(); await page.getByTestId("payroll-super-take-SEC0200AU").click(); await page.getByTestId("payroll-super-member").fill("M 77"); await expect(plan).toHaveText("Super"); await fits("super"); await shot("super"); await tick(); await save.click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-now-super")).toHaveText("Second Made-up Super, member M 77"); await expect(page.getByTestId("payroll-ready")).not.toContainText("Super");
    await edit("pay"); await expect(page.getByTestId("payroll-extra-add")).toBeHidden(); await page.getByTestId("payroll-more").locator("summary").click(); await page.getByTestId("payroll-rate").fill("71"); await page.getByTestId("payroll-extra-add").click(); await expect(selectOf(page.getByTestId("payroll-extra-item-0")).locator('option[value="allowance:KM"]'), "an amount for each kilometre is entered by payroll").toHaveCount(0); await choose(page.getByTestId("payroll-extra-item-0"), "allowance:TOOL"); await page.getByTestId("payroll-extra-amount-0").fill("0"); await tick(); await save.click();
    await expect(page.getByTestId("payroll-error-extra0")).toContainText("Enter the amount for each pay, more than 0."); await expect(page.getByTestId("payroll-check")).toContainText("Nothing was saved"); expect(sql(`select trim_scale(rate) from hr.employee_pay where profile_id = '${id}'`), "all or nothing").toBe("72"); await page.getByTestId("payroll-extra-amount-0").fill("25"); await page.getByTestId("payroll-rate").fill("72");
    await expect(plan).toHaveText("Regular extras"); await fits("the extras"); await shot("extras"); await save.click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-now-extras")).toContainText("Tool allowance $25.00");
    // the start date: a reason, and the hours before it said first
    await tab("details"); await page.getByTestId("employee-job-edit").click(); await expect(plan).toBeVisible(); await pick(page, "staff-employment-department", "Kitchen"); await fits("the job form"); await page.getByTestId("payroll-startDate").fill("2026-06-01"); await tick(); await save.click(); await expect(page.getByTestId("payroll-error-startReason")).toBeVisible(); await page.getByTestId("payroll-startReason").fill("Typed wrong before"); await save.click(); await expect(page.getByTestId("payroll-warning")).toContainText("Hours are already recorded from 2 Mar 2026"); await expect(save).toHaveText("Save anyway"); expect(sql(`select department from hr.employment where profile_id = '${id}'`), "all or nothing").toBe("");
    await save.click(); await expect(form).toHaveCount(0); expect(sql(`select joining_date || ' ' || (select detail->>'reason' from hr.staff_audit where profile_id = '${id}' and action = 'start_date_changed') from hr.employment where profile_id = '${id}'`)).toBe("2026-06-01 Typed wrong before"); expect(sent().at(-1)!.fields).toEqual(["startDate"]); await expect(page.getByTestId("employee-job")).toContainText("Kitchen"); await expect(page.getByTestId("employee-start")).toHaveText("1 June 2026"); await tab("pay");
    // not paid through Xero: nothing goes, and the list says who
    const count = sent().length; await edit("pay"); await page.getByTestId("payroll-in-xero").uncheck(); await page.getByTestId("payroll-rate").fill("80"); await expect(page.getByTestId("payroll-plan")).toHaveCount(0); await save.click(); await expect(form).toHaveCount(0); await expect(page.getByTestId("payroll-state")).toContainText("Nothing goes to Xero"); expect(sent()).toHaveLength(count);
    await page.goto("/admin/staff/payroll"); await page.getByTestId("payroll-setup-open").click(); { const staffPart = page.getByTestId("setup-staff"); await expect(staffPart).toBeVisible(); if (!(await page.getByTestId("xero-people").count())) await page.getByTestId("setup-staff-toggle").click(); } await expect(page.getByTestId("xero-not-paid")).toContainText(last); await expect(page.getByTestId("xero-reconnect")).toHaveCount(0); sql(`update hr.xero_link set access = array['payroll.employees'] where id`); await page.reload(); await page.getByTestId("payroll-setup-open").click(); await expect(page.getByTestId("setup-connection")).toHaveAttribute("data-done", "false"); await expect(page.getByTestId("xero-reconnect")).toContainText("Reconnect Xero once to use this"); await fits("the list");
    // PAYROLL-LIVE-TEST: after a reset of the Demo Company the sign-in reaches no organisation: Reconnect is offered, not "Connected"
    world.gone = true; await page.reload(); await expect(page.getByTestId("payroll-xero-error")).toContainText("No Xero organisation is connected"); await page.getByTestId("payroll-reconnect").click(); await expect(page.getByTestId("xero-lost")).toContainText("Reconnect Xero"); await expect(page.getByTestId("xero-lost-button")).toBeEnabled(); await expect(page.getByTestId("xero-link")).toContainText("Reconnect needed"); await fits("reconnect");
    unlinkXero(before, `'${id}'`, sid);
  });

  test(`Payroll for somebody new (${label}): after Add as Active, what is missing, a tax file number that is never kept, a refused bank and Retry, Later`, async ({ page }) => {
    test.setTimeout(240_000);
    const TFN = "123456782", tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zn${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, sid = randomUUID(), tenant = `N-${tag}`, by = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`), before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')");
    sql(`set session_replication_role = replica; insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E New ${tag}', 'fortnightly', '2026-01-05')`); linkXero(tenant, []); sql("update hr.xero_link set default_super_fund_id = 'F-1' where id");
    const world = await playXero(page, tenant, by), fits = (what: string) => fitsAll(page, size, what), shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/payroll-new-${name}-${label}.png` }); };
    const nowhere = async () => { expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.body.innerText, [...document.querySelectorAll("input")].map((i) => i.value)]))).not.toMatch(/123\D?456\D?782/); };
    const plan = page.getByTestId("payroll-changes"), save = page.getByTestId("payroll-save");
    const add = async (first: string) => { await page.goto("/admin/staff/employees"); await page.getByTestId("employee-add").click(); await page.getByTestId("employee-mode-active").check(); await page.getByTestId("employee-firstName").fill(first); await page.getByTestId("employee-lastName").fill(last); await page.getByTestId("employee-email").fill(`zn.${first.toLowerCase()}.${tag}@example.test`);
      await page.getByRole("dialog").getByRole("combobox", { name: "Role" }).click(); await page.getByRole("option", { name: /^Trainer/ }).first().click(); await choose(page.getByTestId("employee-job-type-add"), "full_time"); await page.getByTestId("employee-save").click(); await expect(page.getByTestId("payroll-form")).toBeVisible(); await expect(page.getByRole("dialog")).toHaveCount(1); return sql(`select id from hr.staff_profiles where last_name = '${last}' and first_name = '${first}'`); };
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size);
    const home = await playAddresses(page); const yara = await add("Yara"), step = (n: number) => page.getByTestId(`payroll-step-${n}`), next = page.getByTestId("payroll-next"), jump = (n: number) => page.getByTestId("payroll-form").getByTestId("steps").getByRole("button").nth(n - 1).click();
    await expect(step(1)).toBeVisible(); await expect(step(2)).toBeHidden(); await expect(save).toHaveCount(0); await expect(page.getByTestId("payroll-in-xero")).toBeChecked(); await expect(plan).toContainText("Not added yet."); await expect(plan).toContainText("Date of birth"); await expect(page.getByTestId("payroll-super-missing")).toContainText("Where their super goes"); await expect(page.getByTestId("payroll-cancel")).toHaveText("Later"); await fits("step 1"); await shot("step-1");
    // Next marks what is blank once; the second press would leave it for later
    await next.click(); await expect(page.getByTestId("payroll-error-phone")).toHaveText("Still needed."); await expect(page.getByTestId("payroll-step-left")).toContainText("3 details left. Press Next again"); await expect(step(1)).toBeVisible();
    await page.locator("#payroll-phone").fill(`04${String(RUN).slice(-6)}${label === "phone" ? 91 : 90}`); const type = async (...boxes: [string, string][]) => { for (const [field, value] of boxes) await page.getByTestId(`payroll-${field}`).fill(value); }; await type(["dateOfBirth", "1994-04-05"]);
    await expect(page.getByTestId("payroll-address_street")).toHaveCount(0); await home.pick("9 New St Cob", 0); await expect(page.getByTestId("payroll-address_picked")).toContainText("9 New St, Coburg VIC 3058"); await next.click();
    // a wrong box is marked on its own step
    await expect(step(2)).toBeVisible(); await expect(step(1)).toBeHidden(); await type(["startDate", today()], ["jobTitle", "Trainer"], ["hoursWeek", "99"]); await choose(page.getByTestId("payroll-payScheduleId"), sid); await choose(page.getByTestId("payroll-payBasis"), "salary"); await type(["rate", "85000"]); await fits("step 2"); await shot("step-2"); await next.click(); await expect(page.getByTestId("payroll-error-hoursWeek")).toContainText("at most"); await expect(step(2)).toBeVisible(); await type(["hoursWeek", "38"]); await next.click();
    await expect(step(3)).toBeVisible(); await type(["accountName", `Yara ${last}`], ["bsb", "062-000"], ["accountNumber", "12344321"]); await choose(page.getByTestId("payroll-super-choice"), "own"); await expect(page.getByTestId("payroll-super-missing")).toContainText("Super fund"); await expect(page.getByTestId("payroll-super-missing")).toContainText("Super member number");
    await choose(page.getByTestId("payroll-super-choice"), "default"); await page.getByTestId("payroll-super-member").fill("Y1"); await expect(page.getByTestId("payroll-super-missing")).toHaveCount(0); await fits("step 3"); await shot("step-3");
    // nothing typed is lost between the steps
    await page.getByTestId("payroll-back").click(); await expect(page.getByTestId("payroll-rate")).toHaveValue("85000");
    // step 3 is complete, so Next goes on to step 4, where Save stands in its place: a quick second and third press save nothing
    const spot = (await next.boundingBox())!; for (let i = 0; i < 3; i++) { await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2); await page.waitForTimeout(120); }
    await expect(step(4)).toBeVisible(); await expect(save).toBeEnabled(); await expect(page.getByTestId("payroll-accountNumber")).toHaveValue("12344321"); await expect(page.getByTestId("payroll-summary")).toContainText("Salary $85,000.00"); expect(sql(`select count(*) from hr.employee_pay where profile_id = '${yara}'`), "Next saves nothing").toBe("0");
    for (const [field, value] of [["taxResidency", "resident"], ["taxThreshold", "yes"], ["studyLoan", "no"]]) await choose(page.getByTestId(`tax-${field}`), value); if (await page.getByTestId("tax-jobType").count()) await choose(page.getByTestId("tax-jobType"), "full_time");
    // PAYROLL-LIVE-TEST: the tax file number, the fund and the member number are named too; what was typed already is not
    await expect(plan).toContainText("Tax file number"); await expect(plan).not.toContainText("account name");
    await expect(page.getByTestId("tax-tfn")).toHaveCount(0); await expect(page.getByTestId("tfn-needed")).toHaveText("Tax file number needed"); const number = page.getByTestId("tfn-input"); await expect(number).toHaveAttribute("autocomplete", "off"); await number.fill("123456789"); await save.click(); await expect(page.getByTestId("tfn-error")).toContainText("not a real"); await number.fill(TFN); await jump(2); await type(["hoursWeek", "99"]); await jump(4); await save.click(); await expect(step(2), "a Save that fails goes to the right step").toBeVisible(); await expect(page.getByTestId("payroll-error-hoursWeek")).toContainText("at most"); expect(world.asked).toHaveLength(0); expect(sql(`select count(*) from hr.employee_pay where profile_id = '${yara}'`), "all or nothing").toBe("0"); await fits("the form");
    // everything goes at once; Xero refuses the bank account, and Retry sends only that
    await page.getByTestId("payroll-hoursWeek").fill("38"); await jump(4); await number.fill(""); await expect(plan).toContainText("Not added yet."); await expect(plan).toContainText("1 detail left"); await number.fill(TFN); await expect(plan).toContainText("is added with everything on this form");
    // a forgotten tick does not lose the number: nothing is saved, and it is still in its box
    await save.click(); await expect(page.getByTestId("payroll-error-demo")).toContainText("the tax file number you typed would be lost"); await expect(number).not.toHaveValue(""); expect(world.asked).toEqual([]);
    await page.getByTestId("xero-demo-tick").check(); await expect(page.getByTestId("payroll-error-demo")).toHaveCount(0); world.badBank = true; await shot("ready"); await save.click(); await expect(page.getByTestId("payroll-failed")).toContainText("Xero did not take the bank account."); expect(world.asked.map((a) => a.action)).toEqual(["add"]); expect(world.asked[0].taxFileNumber!.replace(/\D/g, "")).toBe(TFN); await nowhere();
    world.badBank = false; await expect(save).toHaveText("Retry"); await save.click(); await expect(page.getByTestId("payroll-form")).toHaveCount(0); expect(world.asked.at(-1)!.fields).toEqual(["bank"]); await expect(page).toHaveURL(new RegExp(yara)); await expect(page.getByTestId("payroll-note")).toHaveCount(0); await nowhere();
    await page.goto(`/admin/staff/employees/${yara}?tab=pay`); await expect(page.getByTestId("payroll-ready")).toContainText("Ready to be paid"); await expect(page.getByTestId("payroll-now-tfn")).toContainText("Given to Xero"); await expect(page.getByTestId("payroll-now-super")).toHaveText("Made-up Super, member Y1"); await expect(page.getByTestId("payroll-now-bank")).toContainText("ending 321"); await page.getByRole("button", { name: "More for bank" }).click(); await page.getByTestId("bank-reveal").click(); await expect(page.getByTestId("payroll-bank-full")).toContainText("12344321"); await fits("the card"); await shot("card");
    // PAYROLL-LIVE-TEST: details saved by mistake go with a reason; nothing is sent to Xero, and what was not ticked stays
    const before2 = world.asked.length, clear = page.getByTestId("payroll-clear"), go = page.getByTestId("payroll-clear-save"); await page.getByRole("button", { name: "More for bank" }).click(); await page.getByTestId("payroll-remove-bank").click(); await expect(go).toBeDisabled(); await page.getByTestId("payroll-clear-bank").check(); await page.getByTestId("payroll-clear-tax").check(); await expect(go).toBeDisabled(); await page.getByTestId("payroll-clear-reason").fill("Test data entered by mistake"); await fits("Remove payroll details"); await shot("remove");
    await go.click(); await expect(clear).toHaveCount(0); await expect(page.getByTestId("payroll-saved")).toContainText("Removed: Bank account, Tax details"); await expect(page.getByRole("button", { name: "More for bank" })).toHaveCount(0); await expect(page.getByTestId("payroll-now-super")).toHaveText("Made-up Super, member Y1"); expect(world.asked.length).toBe(before2);
    expect(sql(`select (select count(*) from hr.employee_bank where profile_id = '${yara}') || '/' || (select tax_residency || study_loan || '/' || super_choice from hr.staff_profiles where id = '${yara}') || '/' || (select detail->>'reason' from hr.staff_audit where profile_id = '${yara}' and action = 'payroll_cleared')`)).toBe("0//default/Test data entered by mistake");
    // PAYROLL-LIVE-TEST: the balance beside the name follows leave that was just added
    const off = sql(`set session_replication_role = replica; update hr.employment set joining_date = '2026-01-05' where profile_id = '${yara}'; insert into hr.leave_ledger(profile_id, leave_type_id, entry_kind, hours, effective_date, reason) select '${yara}', id, 'opening', 7.6, hr.local_date(now()) - 14, 'opening' from hr.leave_types where code = 'annual'; select d::date from generate_series(hr.local_date(now()) - 10, hr.local_date(now()), interval '1 day') d where extract(isodow from d) < 6 and not hr.is_public_holiday(d::date) order by d desc limit 1`).split("\n").pop()!.trim();
    await page.goto("/admin/staff/leave"); await page.getByTestId("leave-add-open").click(); await page.getByTestId("leave-add-search").fill(last); const mine = page.getByTestId("leave-add-people").locator("li"); await expect(mine).toContainText("7.60 h"); await page.getByTestId(`leave-add-pick-${yara}`).check(); await page.getByTestId("leave-add-start").fill(off); await page.getByTestId("leave-add-end").fill(off);
    await page.getByTestId("leave-add-save").click(); await expect(page.getByTestId("leave-add-results")).toContainText("entered and approved"); await expect(mine).toContainText("0.00 h");
    expect(sql(`select (select count(*) from hr.staff_audit where profile_id = '${yara}' and detail::text like '%${TFN}%') || '/' || (select count(*) from hr.xero_employees where details::text like '%${TFN}%')`)).toBe("0/0");
    // Later: added in Skyline, and their page and the list say what is still needed
    const nico = await add("Nico"); await page.getByTestId("payroll-cancel").click(); await expect(page).toHaveURL(new RegExp(nico)); await expect(page.getByTestId("payroll-note")).toContainText("Not in Xero yet"); await expect(page.getByTestId("payroll-note")).toContainText(/\d+ things left/); const left = page.getByTestId("payroll-note").getByText("Tax file number", { exact: true }); await expect(left).toBeHidden(); await page.getByTestId("payroll-note").locator("summary").click(); await expect(left).toBeVisible(); await expect(page.getByTestId("payroll-note")).toContainText("Bank account"); { const n = (await page.getByTestId("payroll-note").textContent())!.match(/\d+ things left/)![0]; await page.getByTestId("employee-tab-pay").click(); await expect(page.getByTestId("payroll-ready"), "the same count on Pay").toContainText(n); await page.getByTestId("employee-tab-details").click(); } await fits("the person's page"); await shot("later");
    await page.goto("/admin/staff/payroll"); await page.getByTestId("payroll-setup-open").click(); await expect(page.getByTestId(`xero-status-${nico}`)).toContainText("details left"); await page.getByTestId(`xero-payroll-${nico}`).click(); await expect(page.getByTestId("payroll-form")).toBeVisible(); await expect(page).toHaveURL(/staff\/payroll/);
    unlinkXero(before, `select id from hr.staff_profiles where last_name = '${last}'`, sid);
  });
}

test("Payroll after activating somebody from onboarding: the form follows in the same drawer, and Later leaves them not in Xero yet", async ({ page }) => {
  test.setTimeout(180_000);
  const who = await staffAt(adminClient, "xero-act", "offer_signed"), tenant = `Q-${RUN}`, before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')");
  linkXero(tenant, [], { calendars: [] }); sql("update hr.xero_link set payroll_calendar_id = '' where id");
  // the activation itself is tested in staff-admin.spec: here its answer for somebody who has a password already
  await page.route("**/functions/v1/staff-admin*", async (route) => {
    if (route.request().method() !== "POST" || (route.request().postDataJSON() as { action?: string }).action !== "activate") return route.continue();
    sql(`set session_replication_role = replica; update hr.staff_profiles set status = 'active' where id = '${who.id}'`); await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ ok: true, activated: true }) });
  });
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.goto(`/admin/staff/employees/${who.id}`); await staffAction(page, "activate"); await page.getByTestId("staff-joining-date").fill(today()); await page.getByTestId("staff-decision-confirm").click();
  await expect(page.getByTestId("payroll-form")).toBeVisible(); await expect(page.getByRole("dialog")).toHaveCount(1); await expect(page.getByTestId("payroll-changes")).toContainText("Choose the payroll calendar"); await page.getByTestId("payroll-cancel").click(); await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("payroll-note")).toContainText("Not in Xero yet"); unlinkXero(before, `'${who.id}'`, "");
});

for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Onboarding tax questions (${label}): three answers needed to submit, no tax file number, a foreign resident is not asked about the threshold`, async ({ page }) => {
    test.setTimeout(180_000);
    const p = await applyAsStaff(`tax-${label}`); await staffAdmin(adminClient, { action: "send_invite", profileId: p.id, purpose: "documents" }); const token = linkToken((await waitForHrMail(p.email, /your documents/i)).text);
    const saved = await onboard({ action: "save", t: token, patch: { first_name: "Tax", last_name: "Lab", date_of_birth: "1990-05-06", address_street: "1 E2E St", address_suburb: "Melbourne", address_state: "VIC", address_postcode: "3000", address_country: "Australia", emergency_name: "Em", emergency_relationship: "Sibling", emergency_phone: "+61 422 333 444", is_australian_citizen: true, nationality: "Australian", passport_number: "PE1234567", phone: `+614${String(RUN).slice(-6)}${label === "phone" ? 61 : 60}` } }); expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await onboard({ action: "upload", t: token, category: "Passport", expiryDate: inDays(1500) }, { bytes: pdfFor("Passport"), name: "Passport.pdf" })).status).toBe(200);
    const early = await onboard({ action: "submit", t: token }); expect(early.status).not.toBe(200); expect(JSON.stringify(early.body)).toContain("Tell us your residency status for tax purposes.");
    await page.setViewportSize(size); await page.goto(`/staff/onboard#t=${token}`); await page.getByTestId("staff-stepper").getByRole("button", { name: /Tax/ }).click(); const step = page.getByTestId("staff-step-tax"); await expect(step).toBeVisible(); await expect(page.getByTestId("staff-tax-note")).toContainText("We do not ask for your tax file number"); await expect(step).not.toContainText(/superannuation/i); await expect(page.getByTestId("staff-tax_residency-whm")).toHaveCount(0); await expect(step.locator("input")).toHaveCount(0);
    await page.getByTestId("staff-next").click(); await expect(page.getByText("Tell us your residency status for tax purposes.")).toBeVisible(); await expect(page.getByText("Tell us whether you have a study or training support loan.")).toBeVisible();
    await page.getByTestId("staff-tax_residency-resident").click(); await page.getByTestId("staff-tax_free_threshold-yes").click(); await page.getByTestId("staff-study_loan-no").click(); if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/wizard-tax-${label}.png`);
    await page.getByTestId("staff-tax_residency-foreign").click(); await expect(page.getByTestId("staff-tax-foreign")).toBeVisible(); await expect(page.getByTestId("staff-tax_free_threshold-yes")).toHaveCount(0); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    // three quick presses on Continue send nothing
    await pressNextTooOften(page, page.getByTestId("staff-next"), page.getByTestId("staff-submit"), process.env.E2E_SHOTS_DIR ? `${process.env.E2E_SHOTS_DIR}/next-onboarding-${label}.png` : undefined); expect(sql(`select status from hr.staff_profiles where id = '${p.id}'`), "nothing was sent").not.toBe("documents_submitted");
    await expect(page.getByTestId("staff-review-tax")).toContainText("Foreign resident"); await expect(page.getByTestId("staff-problems")).toContainText("All required fields are complete."); await expect.poll(() => sql(`select tax_residency || '/' || tax_free_threshold || '/' || study_loan from hr.staff_profiles where id = '${p.id}'`)).toBe("foreign//no"); await page.getByTestId("staff-submit").click(); await expect.poll(() => sql(`select status from hr.staff_profiles where id = '${p.id}'`)).toBe("documents_submitted");
  });
}

// HR-SCREENS-FINISH (owner 2026-12-30): somebody still onboarding has the header, menu, tabs and cards of the employee page, with every action and stage.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Onboarding page (${label}): one header, one main button, every action in the menu, cards, nothing cut off`, async ({ page }) => {
    test.setTimeout(300_000);
    const admin = await createAdmin(`onb-${label}`), client = await signedInClient(admin.email), shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/onboarding-${name}-${label}.png`); };
    const applied = await applyAsStaff(`onba${label}`), offer = await staffAt(client, `onbo${label}`, "offer_sent");
    await signInAsAdmin(page, admin.email); await page.setViewportSize(size);
    await page.goto(`/admin/staff/employees/${applied.id}`);
    const header = page.getByTestId("staff-header"); await expect(header).toContainText("No start date yet"); await expect(page.getByTestId("staff-summary")).toHaveCount(0);
    expect(await staffActions(page)).toEqual(["Add pay details", "Send document link", "Withdraw / reject"]); await expect(page.locator("[data-testid^='onboarding-step-']")).toHaveCount(9);
    await fitsAll(page, size, "the new applicant"); await shot("applied");
    await page.goto(`/admin/staff/employees/${offer.id}`);
    expect(await staffActions(page)).toEqual(["Send the offer email again", "Withdraw offer", "Withdraw / reject"]); await header.getByRole("button", { name: /^More for / }).click(); await shot("menu"); await expect(page.getByTestId("message-staff")).toBeVisible(); await page.keyboard.press("Escape");
    await expect(page.getByTestId("staff-personal")).toContainText("6 May 1990"); await expect(page.getByTestId("staff-contact")).toContainText("Melbourne"); await expect(page.getByTestId("staff-emergency")).toContainText("Sibling"); await fitsAll(page, size, "Details"); await shot("details");
    // the job is edited in its card
    await page.getByTestId("staff-employment-edit").click(); await pick(page, "staff-employment-department", "Kitchen"); await fitsAll(page, size, "the job form"); await page.getByTestId("staff-employment-save").click(); await expect(page.getByTestId("staff-employment")).toContainText("Kitchen");
    for (const tab of ["documents", "offer", "emails"] as const) { await staffTab(page, tab); await expect(page.getByTestId(tab === "documents" ? "staff-documents" : tab === "offer" ? "bank-bsb" : "staff-timeline")).toBeVisible(); await fitsAll(page, size, tab); await shot(tab); }
    await staffTab(page, "documents"); await page.locator("[data-testid^='staff-doc-details-']").first().click(); await fitsAll(page, size, "a document's details"); expect(await page.getByTestId("staff-documents").evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth), "the documents fit without sliding").toBeLessThanOrEqual(1); await shot("document-open");
  });

  // "The floating Logi button must never cover a button or field, on desktop or phone, on any admin screen or drawer."
  test(`Logi (${label}) never covers a button, field or word, wherever it was put, and is always there`, async ({ page }) => {
    test.setTimeout(300_000);
    const admin = await createAdmin(`logi-${label}`); await signInAsAdmin(page, admin.email); await page.setViewportSize(size);
    const uid = sql(`select id from auth.users where email = '${admin.email}'`), logi = page.getByTestId("assistant-launcher");
    const covered = () => page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-testid=assistant-launcher]"); if (!el) return ["Logi is missing"]; const r = el.getBoundingClientRect(); if (!el.checkVisibility({ visibilityProperty: true })) return ["Logi is hidden"];
      if (r.left < 0 || r.top < 0 || r.right > document.documentElement.clientWidth || r.bottom > innerHeight) return ["Logi is off the screen"]; if (!el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))) return ["Logi is behind something"];
      // a button or field counts with its whole box, a text with its words (the empty rest of a row is free); in the page header only the header counts, the page scrolls behind it
      return [...document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [role=button], [role=combobox], td, dd, dt, h1, h2")].filter((e) => { if (el.contains(e) || !e.checkVisibility({ visibilityProperty: true }) || (el.dataset.docked === "true" && (!e.closest("header") || e.closest("main")))) return false; const words = document.createRange(); words.selectNodeContents(e); return [...(e.matches("td, dd, dt, h1, h2") ? words.getClientRects() : [e.getBoundingClientRect()])].some((b) => b.width > 1 && b.height > 1 && b.left < r.right - 1 && b.right > r.left + 1 && b.top < r.bottom - 1 && b.bottom > r.top + 1); }).map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? e.tagName).slice(0, 40)); });
    const person = sql("select id from hr.staff_profiles where status = 'active' order by created_at desc limit 1");
    const places = [{ edge: "right", offset: 700, min: false }, { edge: "right", offset: 300, min: false }, { edge: "top", offset: 860, min: false }, { edge: "bottom", offset: 700, min: false }, { edge: "left", offset: 400, min: true }];
    for (const [i, at] of ["/admin/staff/employees", `/admin/staff/employees/${person}`, `/admin/staff/employees/${person}?view=onboarding`, "/admin/staff/payroll", "/admin/staff/leave", "/admin/students", "/admin/settings"].entries()) for (const place of i < 2 ? places : [places[0], places[2]]) {
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`logi-launcher:${uid}`, JSON.stringify(place)]); await page.goto(at); await expect(logi).toBeVisible(); await expect(page.locator("main h1").first()).toBeVisible();
      for (const y of [0, 170, 390, 2000]) { await page.evaluate((to) => scrollTo(0, to), y); await expect.poll(covered, { message: `${at}, ${place.edge} ${place.offset}, scrolled ${y}`, timeout: 4000 }).toEqual([]); }
      if (label === "phone" || place.edge === "top") await expect(logi).toHaveAttribute("data-docked", "true");
    }
    // a menu opened under it moves it away; in a drawer it is behind the drawer; a press opens it; dragged out of the header it stays where it is put
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`logi-launcher:${uid}`, JSON.stringify(places[2])]); await page.goto(`/admin/staff/employees/${person}`); await expect(logi).toBeVisible();
    if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/logi-${label}.png`);
    if (label === "desktop") { const b = (await logi.boundingBox())!; await page.mouse.move(b.x + 18, b.y + 18); await page.mouse.down(); await page.mouse.move(1000, 600, { steps: 5 }); await page.mouse.move(1380, 760, { steps: 5 }); await page.mouse.up(); await expect(logi).toHaveAttribute("data-docked", "false"); await expect(logi).toHaveAttribute("data-edge", "right"); await expect.poll(covered).toEqual([]); if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/logi-dragged.png`); }
    await page.getByTestId("assistant-open").or(page.getByTestId("assistant-restore")).click(); await expect(page.getByTestId("assistant-drawer")).toBeVisible();
    await page.waitForTimeout(500); expect(await page.evaluate(() => { const l = document.querySelector("[data-testid=assistant-launcher]")!.getBoundingClientRect(), d = document.querySelector("[data-testid=assistant-drawer]")!, x = document.elementFromPoint((l.left + l.right) / 2, (l.top + l.bottom) / 2); return d.contains(x) || !!x?.closest("[data-testid=assistant-drawer-layer]"); }), "a drawer is above Logi").toBe(true);
  });
}

// HR-PEOPLE-CLEAR (owner 2026-12-30): the Employees list, Details, Pay and Leave of an employee, "as clear as Users & Permissions".
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`People clear (${label}): the list, Details, Pay with what is left, Leave with one way to correct a balance`, async ({ page }) => {
    test.setTimeout(300_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zc${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, ana = randomUUID(), bea = randomUUID(), cal = randomUUID(), sid = randomUUID(), tenant = `C-${tag}`, before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')"), boss = await createAdmin(`people-${label}`);
    const year = Number(today().slice(0, 4)) + 1, type = (code: string) => `(select id from hr.leave_types where code = '${code}' and tenant_id = '${rtoOf()}')`, mobile = `+614${String(RUN).slice(-6)}${label === "phone" ? 71 : 70}`;
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth) values ('${ana}', 'Ana', '${last}', 'zc.ana.${tag}@example.test', '${mobile}', 'active', '1991-02-03'), ('${bea}', 'Bea', '${last}', 'zc.bea.${tag}@example.test', null, 'inactive', null), ('${cal}', 'Cal', '${last}', 'zc.cal.${tag}@example.test', null, 'active', null); insert into hr.staff_applications(profile_id) values ('${ana}'), ('${bea}'), ('${cal}') on conflict do nothing;
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${ana}', 'Trainer', 'full_time', '2026-01-05'), ('${bea}', '', 'full_time', null), ('${cal}', '', 'full_time', null); insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Clear ${tag}', 'fortnightly', '2026-01-05'); insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${ana}', '${sid}', 'hourly', 50, 40);
      insert into hr.leave_ledger(profile_id, leave_type_id, entry_kind, hours, effective_date, reason) values ('${ana}', ${type("annual")}, 'opening', 12, '2026-03-02', 'Balance from the old payroll'), ('${ana}', ${type("annual")}, 'accrual', 3.08, '2026-12-27', 'Accrual for 2026-12-14 to 2026-12-27 on 80.00 ordinary hours');
      insert into hr.leave_requests(profile_id, leave_type_id, start_date, end_date, unit, quantity, hours, status, note, created_by) values ('${ana}', ${type("annual")}, '${year}-06-15', '${year}-06-15', 'days', 1, 8, 'pending', 'A family day', '${ana}')`);
    linkXero(tenant, [{ id: `XC${tag}`, firstName: "Ana", lastName: last, email: `zc.ana.${tag}@example.test`, status: "ACTIVE", payrollCalendarId: "CAL" }]); sql(`select public.hr_xero_details_store(jsonb_build_array(jsonb_build_object('id', 'XC${tag}', 'status', 'ACTIVE', 'payrollCalendarId', 'CAL', 'details', ${asXero(ana)})))`);
    const shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/clear-${name}-${label}.png`); }, fits = (what: string) => fitsAll(page, size, what), hours = (code: string) => Number(sql(`select hr.leave_balance('${ana}', ${type(code)})`));
    await signInAsAdmin(page, boss.email); await page.setViewportSize(size); await page.goto("/admin/staff/employees");
    // the list opens on Active, A to Z, with counts; it finds a name, an email and a mobile
    const row = page.getByTestId(`employee-row-${ana}`), find = page.getByLabel("Search employees"), tab = (name: RegExp) => page.getByRole("tab", { name }); await expect(tab(/^Active \d+$/)).toHaveAttribute("aria-selected", "true"); await expect(row).toBeVisible(); for (const name of [/^Onboarding \d+$/, /^Inactive \d+$/, /^All \d+$/]) await expect(tab(name)).toBeVisible();
    const names = await page.locator("[data-testid^='employee-row-'] .cell-main a").evaluateAll((all) => all.map((a) => (a.querySelector("span.min-w-0")?.firstChild?.textContent ?? "").toLowerCase())); expect(names.length).toBeGreaterThan(1); expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en-AU", { sensitivity: "base" })));
    for (const text of [`ana ${last}`, `zc.ana.${tag}`, `0${mobile.slice(3)}`]) { await find.fill(text); await expect(page.locator("[data-testid^='employee-row-']")).toHaveCount(1); await expect(row).toBeVisible(); }
    for (const text of [`zc.ana.${tag}@example.test`, "Trainer", /\d+ of \d+/, "Active", /\d+ left/]) await expect(row).toContainText(text); await find.fill(last); await expect(page.getByTestId(`employee-payroll-${cal}`)).toHaveText("Not in Xero"); await fits("the list"); await shot("list");
    await row.getByRole("button", { name: /^Actions for/ }).click(); for (const id of ["staff-message", "staff-status", "staff-delete"]) await expect(page.getByTestId(`${id}-${ana}`)).toBeVisible(); await shot("menu"); await page.keyboard.press("Escape"); await tab(/^Inactive/).click(); await expect(page.getByTestId(`employee-row-${bea}`)).toContainText("Inactive"); await expect(row).toHaveCount(0); await tab(/^Active/).click();
    // the whole row opens the drawer over the list; the payroll words are the same there
    const count = (await page.getByTestId(`employee-payroll-${ana}`).textContent())!.replace(" left", ""); await row.getByText("Trainer").click(); const drawer = page.getByRole("dialog"); await expect(drawer.getByTestId("employee-header")).toContainText("Ana"); await expect(page).toHaveURL(/staff\/employees\?.*drawer=/); await drawer.getByTestId("employee-tab-pay").click(); await expect(drawer.getByTestId("payroll-ready")).toContainText(new RegExp(`^${count} things? left`)); await fits("the drawer");
    // Details: one card with four sections, a blank is "Add", and the rest is closed with one line
    await page.goto(`/admin/staff/employees/${ana}`); for (const part of ["personal", "contact", "job", "emergency"]) await expect(page.getByTestId(`employee-${part}-edit`)).toHaveCount(1); await expect(page.getByTestId("employee-courses-card")).toContainText("No courses yet"); await expect(page.getByTestId("trainer-development-card")).toContainText("none in 12 months"); await expect(page.getByTestId("employee-workload")).toHaveCount(0); await fits("Details"); await shot("details");
    await page.getByTestId("employee-courses-card-open").click(); await expect(page.getByTestId("employee-courses")).toBeVisible(); await page.getByTestId("trainer-development-card-open").click(); await expect(page.getByTestId("trainer-development")).toBeVisible(); await page.getByRole("button", { name: "Add manager" }).click(); await expect(page.getByTestId("payroll-startDate")).toHaveValue("2026-01-05"); await expect(page.getByTestId("payroll-jobTitle-value")).toHaveText("Trainer"); await expect(page.getByTestId("staff-employment-title")).toHaveCount(0); await expect(page.getByRole("dialog")).toHaveCount(0);
    await pick(page, "payroll-jobTitle", "Senior Trainer"); await pick(page, "staff-employment-department", "Training"); await fits("the job form"); await shot("job"); await page.getByTestId("payroll-cancel").click(); const lose = page.getByTestId("discard-changes"); await page.waitForTimeout(300); if (await lose.isVisible()) await lose.click();
    // Pay: what is left, each with an Add that opens exactly that part
    await page.getByTestId("employee-tab-pay").click(); const ready = page.getByTestId("payroll-ready"); await expect(ready).toContainText("things left"); await expect(page.getByTestId("payroll-now-pay")).toHaveText("$50.00 an hour, 40 hours a week"); await expect(page.getByTestId("payroll-status-pay").getByRole("img", { name: "Complete" })).toBeVisible(); for (const part of ["bank", "tax", "super"]) await expect(page.getByTestId(`payroll-status-${part}`)).toContainText("Missing"); await expect(page.getByTestId("payroll-now-xero")).toBeHidden(); await fits("Pay"); await shot("pay");
    await page.getByTestId("payroll-add-bank").click(); await expect(page.getByTestId("payroll-bank-card").getByTestId("payroll-bsb")).toBeInViewport(); await expect(page.getByTestId("tax-taxResidency")).toHaveCount(0); await page.getByTestId("payroll-cancel").click(); await page.getByTestId("payroll-more-details").locator("summary").click(); await expect(page.getByTestId("payroll-now-xero")).toBeVisible(); await fits("Show more"); await page.goto(`/admin/staff/employees/${cal}?tab=pay`); await expect(ready).toContainText(/\d+ things left/); await expect(ready).toContainText("Not in Xero yet"); await fits("Pay with everything left"); await shot("pay-new"); await page.getByTestId("payroll-add-startDate").click(); await expect(page.getByRole("dialog").getByTestId("payroll-startDate")).toBeVisible(); await page.getByRole("dialog").getByTestId("payroll-cancel").click(); await expect(page.getByRole("dialog")).toHaveCount(0); await page.getByTestId("payroll-add-address").click(); await expect(page.getByRole("dialog").getByTestId("payroll-address_search")).toBeVisible(); await expect(page.getByRole("dialog").getByTestId("payroll-bsb")).toHaveCount(0); await page.getByRole("dialog").getByTestId("payroll-cancel").click(); await expect(page.getByRole("dialog")).toHaveCount(0); await page.goto(`/admin/staff/employees/${ana}`);
    // Leave: two figures in days, what waits, and the rest closed
    await page.getByTestId("employee-tab-leave").click(); const annual = page.getByTestId("leave-balance-annual"), saved = page.getByTestId("person-leave-saved"); await expect(annual).toContainText("15.08 h"); await expect(annual).toContainText("1.9 days"); await expect(page.getByTestId("leave-balance-personal")).toContainText("0 days"); await expect(page.getByTestId("person-leave")).toContainText("Leave builds up by itself each time a pay period is locked, and goes down when leave is approved."); await expect(page.getByTestId("person-leave-coming")).toContainText("Waiting for an answer"); await expect(page.getByText("+3.08 h", { exact: true })).toHaveCount(0); await fits("Leave"); await shot("leave");
    await page.getByTestId("person-leave-other-open").click(); await expect(page.getByTestId("person-leave-other")).toContainText("10 paid days a year, when needed"); await page.getByTestId("person-leave-history-open").click(); await expect(page.getByTestId("person-leave-history").locator("li").first()).toContainText(/\+3\.08 h\s*earned, 14 to 27 Dec/); await fits("the open parts"); await shot("leave-open");
    await page.getByTestId("person-leave-add").click(); await expect(page.getByTestId(`leave-add-pick-${ana}`)).toBeChecked(); await fits("Add leave"); await shot("add-leave"); await page.keyboard.press("Escape"); await page.waitForTimeout(300); if (await lose.isVisible()) await lose.click(); await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator("[data-testid^='leave-reject-']").click(); await expect(page.getByRole("dialog")).toContainText("Decline leave"); await page.getByTestId("leave-decision-note").fill("Too many are away"); await page.getByTestId("leave-decision-confirm").click(); await expect(saved).toContainText("declined"); await expect(page.getByTestId("person-leave-coming")).toContainText("nothing waits for an answer"); expect(sql(`select status from hr.leave_requests where profile_id = '${ana}'`)).toBe("rejected");
    // Correct a balance: the question first, Add or Take off, days or hours, and what the balance will be
    const correct = async () => { await page.getByRole("button", { name: /^More for the leave of/ }).click(); await page.getByTestId("leave-correct-open").click(); }, save = page.getByTestId("leave-correct-save"), after = page.getByTestId("leave-correct-after"), amount = page.getByTestId("leave-correct-amount"), way = page.getByTestId("leave-correct-way"), unit = page.getByTestId("leave-correct-unit"), reason = page.getByTestId("leave-correct-reason");
    await correct(); await expect(amount).toHaveCount(0); await expect(save).toBeDisabled(); await page.getByTestId("leave-correct-adjustment").check(); await amount.fill("1"); await reason.fill("Counted twice"); await expect(save).toBeDisabled(); await expect(page.getByTestId("still-missing")).toContainText("Add or Take off"); await way.getByText("Take off", { exact: true }).click(); await expect(after).toContainText("Now 15.08 h, after 7.08 h"); await unit.getByText("Hours", { exact: true }).click(); await expect(after).toContainText("after 14.08 h"); await fits("Correct a balance"); await shot("correct"); await save.click(); await expect(saved).toContainText("15.08 h before, 14.08 h now"); await expect(annual).toContainText("14.08 h"); expect(hours("annual")).toBe(14.08);
    await correct(); await page.getByTestId("leave-correct-opening").check(); await unit.getByText("Days", { exact: true }).click(); await amount.fill("2.5"); await expect(after).toContainText("Now 14.08 h, after 20 h"); await expect(reason).not.toHaveValue(""); await save.click(); await expect(annual).toContainText("20 h"); await expect(annual).toContainText("2.5 days"); expect(sql(`select string_agg(entry_kind || ' ' || trim_scale(hours), ', ' order by created_at desc) from (select * from hr.leave_ledger where profile_id = '${ana}' order by created_at desc limit 2) q`)).toBe("opening 5.92, adjustment -1"); await expect(page.getByTestId("person-leave-history").locator("li").filter({ hasText: "taken off" })).toContainText("Counted twice");
    // the same words and the same form in HR › Leave
    await page.goto("/admin/staff/leave?tab=balances"); await choose(page.getByTestId("leave-balances-person"), ana); await expect(annual).toContainText("20 h"); await expect(page.getByTestId("person-leave-add")).toHaveCount(0); await fits("HR Leave balances"); await shot("hr-balances"); await correct(); await expect(page.getByTestId("leave-correct-opening")).toBeVisible(); await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goto("/admin/staff/leave?tab=opening"); await page.getByTestId(`leave-opening-${ana}-annual`).fill("24"); await expect(page.getByTestId("leave-opening")).toContainText("Now 20 h, after 24 h"); await fits("Opening balances"); await shot("hr-opening"); await page.getByTestId(`leave-correct-${ana}`).click(); await expect(page.getByTestId("leave-correct-opening")).toBeVisible(); await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0); await page.getByTestId("leave-opening-save").click(); await expect(page.getByTestId("leave-opening-saved")).toContainText("1 starting balance set."); expect(hours("annual")).toBe(24);
    unlinkXero(before, `'${ana}', '${bea}', '${cal}'`, sid);
  });
}

// HR-CASUAL-LEAVE (owner 2026-12-30): casual staff build up no paid annual or personal leave, "Job type needed" for active staff without one, and a job type for everybody who is added as Active.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Casual and job types (${label}): the Leave tab of a casual, Job type needed in the list, on Details and on Payroll, and the job type asked when adding`, async ({ page }) => {
    test.setTimeout(240_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zj${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, [cas, was, non, two] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], tenant = `J-${tag}`, before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')"), sid = randomUUID(), boss = await createAdmin(`casual-${label}`);
    const type = (code: string) => `(select id from hr.leave_types where code = '${code}' and tenant_id = '${rtoOf()}')`, jobType = (id: string) => sql(`select coalesce(employment_type, 'none') from hr.employment where profile_id = '${id}'`);
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, status, created_at) select x.id::uuid, x.f, '${last}', 'zj.' || lower(x.f) || '.${tag}@example.test', 'active', now() - interval '300 days' from (values ('${cas}', 'Cas'), ('${was}', 'Was'), ('${non}', 'Non'), ('${two}', 'Two')) x(id, f); insert into hr.staff_applications(profile_id) values ('${cas}'), ('${was}'), ('${non}'), ('${two}') on conflict do nothing; insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Casual ${tag}', 'fortnightly', '2026-01-05'); insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${was}', '${sid}', 'hourly', 40, 40), ('${cas}', '${sid}', 'hourly', 40, 40);
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${cas}', 'Tutor', 'casual', '2026-02-02'), ('${was}', 'Tutor', 'full_time', '2026-02-02'), ('${non}', 'Tutor', null, '2026-02-02'), ('${two}', 'Tutor', null, null); insert into hr.employment_type_history(profile_id, from_date, employment_type) values ('${cas}', '-infinity', 'casual'), ('${was}', '-infinity', 'full_time'); insert into hr.leave_ledger(profile_id, leave_type_id, entry_kind, hours, effective_date, reason) values ('${was}', ${type("annual")}, 'opening', 12, '2026-03-02', 'Balance from the old payroll'), ('${cas}', ${type("long_service")}, 'opening', 4, '2026-03-02', 'Balance from the old payroll')`);
    const shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/casual-${name}-${label}.png`); }, fits = (what: string) => fitsAll(page, size, what);
    await signInAsAdmin(page, boss.email); await page.setViewportSize(size);
    // always casual: the words in place of the two figures, unpaid leave first, and a clear answer for paid annual leave
    await page.goto(`/admin/staff/employees/${cas}`); await expect(page.getByTestId("employee-job-type")).toHaveText("Casual"); await page.getByTestId("employee-tab-leave").click(); const casual = page.getByTestId("leave-casual"); await expect(casual).toHaveText("Casual: no paid annual or personal leave"); await expect(page.getByTestId("leave-balance-annual")).toHaveCount(0); await expect(page.getByTestId("leave-balance-personal")).toHaveCount(0); await expect(page.getByTestId("person-leave")).toContainText("Long service leave builds up by itself"); await fits("the Leave tab of a casual"); await shot("leave");
    await page.getByTestId("person-leave-other-open").click(); await expect(page.getByTestId("person-leave-other")).toContainText("Long service leave"); await expect(page.getByTestId("person-leave-other")).toContainText("10 paid days a year, when needed");
    await page.getByTestId("person-leave-add").click(); await expect(selectOf(page.getByTestId("leave-add-type"))).toHaveValue(sql(`select ${type("unpaid")}`)); const day = sql("select min(d)::date from generate_series(hr.local_date(now()) + 20, hr.local_date(now()) + 60, interval '1 day') d where extract(isodow from d) = 2 and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date)");
    await choose(page.getByTestId("leave-add-type"), sql(`select ${type("annual")}`)); await page.getByTestId("leave-add-start").fill(day); await page.getByTestId("leave-add-save").click(); await expect(page.getByRole("dialog")).toContainText("Casual staff have no paid annual leave. Choose Unpaid leave."); await shot("refused"); await choose(page.getByTestId("leave-add-type"), sql(`select ${type("unpaid")}`)); await page.getByTestId("leave-add-save").click(); await expect.poll(() => sql(`select count(*) from hr.leave_requests where profile_id = '${cas}' and status = 'approved'`)).toBe("1");
    // full time becomes casual on the Job part: said before it is saved; the old balance is named
    await page.goto(`/admin/staff/employees/${was}`); await page.getByTestId("employee-job-edit").click(); await choose(page.getByTestId("staff-employment-type"), "casual"); await pick(page, "staff-employment-department", "Kitchen"); await expect(page.getByTestId("employee-job-form")).toContainText("From today they build up no paid annual or personal leave, and compassionate and community service leave is unpaid. What is built up stays."); await fits("the Job part"); await shot("job"); await page.getByTestId("staff-employment-save").or(page.getByTestId("payroll-save")).first().click(); await expect(page.getByTestId("employee-job-type")).toHaveText("Casual"); expect(jobType(was)).toBe("casual");
    await page.getByTestId("employee-tab-leave").click(); await expect(casual).toContainText("Casual: no paid annual or personal leave"); await expect(page.getByTestId("leave-before-annual")).toContainText("1.5 days (12 h) left from before they became casual"); await expect(page.getByTestId("leave-before-personal")).toHaveCount(0); await fits("a balance from before"); await shot("before");
    // no job type: the list, Details and Payroll say so, and each opens the Job part
    await page.goto("/admin/staff/employees"); await page.getByLabel("Search employees").fill(last); const needed = page.getByTestId(`job-type-needed-${non}`); await expect(needed).toHaveText("Job type needed"); await expect(page.getByTestId(`job-type-needed-${cas}`)).toHaveCount(0); await fits("the list with Job type needed"); await shot("list"); await needed.click(); const job = page.getByTestId("job-drawer"); await expect(job.getByTestId("staff-employment-type")).toBeVisible(); await expect(page).toHaveURL(/staff\/employees$/); await fits("the Job drawer"); await shot("drawer"); await page.keyboard.press("Escape"); await expect(job).toHaveCount(0); expect(jobType(non)).toBe("none");
    await page.goto(`/admin/staff/employees/${non}`); await expect(page.getByTestId("employee-job-type")).toContainText("Job type needed"); await fits("Details with Job type needed"); await shot("details"); await page.getByTestId("employee-job-type-set").click(); await choose(page.getByTestId("employee-job-form").getByTestId("staff-employment-type"), "part_time"); await pick(page, "staff-employment-department", "Kitchen"); await page.getByTestId("staff-employment-save").or(page.getByTestId("payroll-save")).first().click(); await expect(page.getByTestId("employee-job-type")).toHaveText("Part-time contract"); expect(jobType(non)).toBe("part_time");
    linkXero(tenant, []); await playXero(page, tenant, sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`)); await page.goto("/admin/staff/payroll"); const warn = page.getByTestId("job-types-needed"); await expect(warn).toContainText(`Two ${last}`); await expect(warn).not.toContainText(`Non ${last}`); await expect(warn).toContainText("It stops nobody's pay."); await fits("Payroll with Job type needed"); await shot("payroll"); await page.getByTestId(`job-type-set-${two}`).click(); await expect(job).toBeVisible(); await choose(job.getByTestId("staff-employment-type"), "casual"); await pick(job, "staff-employment-department", "Kitchen"); await job.getByTestId("staff-employment-save").or(job.getByTestId("payroll-save")).first().click(); await expect(job).toHaveCount(0); await expect(page.getByTestId(`job-type-set-${two}`)).toHaveCount(0); expect(jobType(two)).toBe("casual");
    // added as Active: the job type is asked, Casual is one of them; for an offer it is not asked here
    await page.goto("/admin/staff/employees"); await page.getByTestId("employee-add").click(); await expect(page.getByTestId("employee-job-type-add")).toHaveCount(0); await page.getByTestId("employee-mode-active").check(); await page.getByTestId("employee-firstName").fill("New"); await page.getByTestId("employee-lastName").fill(last); await page.getByTestId("employee-email").fill(`zj.new.${tag}@example.test`); await page.getByRole("dialog").getByRole("combobox", { name: "Role" }).click(); await page.getByRole("option", { name: /^Trainer/ }).first().click(); await page.getByTestId("employee-save").click(); await expect(page.getByRole("dialog")).toContainText("Choose their job type."); await fits("Add as Active"); await shot("add"); expect(sql(`select count(*) from hr.staff_profiles where email = 'zj.new.${tag}@example.test'`)).toBe("0");
    await choose(page.getByTestId("employee-job-type-add"), "casual"); await page.getByTestId("employee-save").click(); await expect(page.getByTestId("payroll-form")).toBeVisible(); const added = sql(`select id from hr.staff_profiles where email = 'zj.new.${tag}@example.test'`); expect(jobType(added)).toBe("casual"); expect(sql(`select hr.casual_always('${added}')`)).toBe("t"); await page.getByTestId("payroll-cancel").click();
    unlinkXero(before, `'${cas}', '${was}', '${non}', '${two}', '${added}'`, sid);
  });
}

// HR-CASUAL-LEAVE-2 (owner 2026-12-30): compassionate and community service leave of casual staff is unpaid, and everybody reads that before saving: in My HR, in Add leave, when it is approved and in Payroll setup.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Unpaid for casual staff (${label}): My HR, the approval, Add leave for one and for several, and Payroll setup`, async ({ page }) => {
    test.setTimeout(240_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zu${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, ful = randomUUID(), sid = randomUUID(), tenant = `U-${tag}`, words = "Unpaid for casual staff", before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')");
    const typeId = (code: string) => sql(`select id from hr.leave_types where code = '${code}'`), paid = (id: string, code: string) => sql(`select string_agg((j->>'isPaid') || ' ' || (j->>'casualUnpaid') || ' ' || r.status, ', ') from hr.leave_requests r cross join lateral hr.leave_request_json(r) j where r.profile_id = '${id}' and j->>'leaveTypeCode' = '${code}'`);
    const cas = await staffAt(adminClient, `hrms-unpaid-${label}`, "active"), name = sql(`select first_name || ' ' || last_name from hr.staff_profiles where id = '${cas.id}'`);
    sql(`set session_replication_role = replica; update hr.employment set employment_type = 'casual', joining_date = '2026-02-02' where profile_id = '${cas.id}'; delete from hr.employment_type_history where profile_id = '${cas.id}'; insert into hr.staff_profiles(id, first_name, last_name, email, status, created_at) values ('${ful}', 'Ful', '${last}', 'zu.ful.${tag}@example.test', 'active', now() - interval '300 days'); insert into hr.staff_applications(profile_id) values ('${ful}') on conflict do nothing;
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${ful}', 'Tutor', 'full_time', '2026-02-02'); insert into hr.employment_type_history(profile_id, from_date, employment_type) values ('${cas.id}', '-infinity', 'casual'), ('${ful}', '-infinity', 'full_time')`);
    const days = sql("select string_agg(d::date::text, ',') from (select d from generate_series(hr.local_date(now()) + 20, hr.local_date(now()) + 60, interval '1 day') d where extract(isodow from d) between 2 and 4 and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date) order by d limit 3) q").split(",");
    const shot = async (what: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/unpaid-${what}-${label}.png`); }, fits = (what: string) => fitsAll(page, size, what);
    // My HR: said before the request is sent, and only for these two types
    await page.setViewportSize(size); await openMyHr(page, cas.email, "/staff/leave"); await page.getByTestId("my-leave-new").click(); const mine = page.getByTestId("my-leave-type"), note = page.getByTestId("my-leave-unpaid");
    await choose(mine, typeId("fdv")); await expect(note).toHaveCount(0); await choose(mine, typeId("community_service")); await expect(note).toContainText(words); await choose(mine, typeId("compassionate")); await expect(note).toContainText(words); await page.getByTestId("my-leave-start").fill(days[0]); await expect(note).toContainText(`${words}. You can still take it, up to 2 days each time.`); await expect(page.getByTestId("my-leave-drawer")).not.toContainText("2 paid days"); expect(await page.getByTestId("my-leave-start").evaluate((e) => e.getBoundingClientRect().right <= document.querySelector('[data-testid="my-leave-unpaid"]')!.getBoundingClientRect().right + 1), "the fields are as wide as the form").toBe(true); await fits("Request leave of a casual"); await shot("my-request"); await page.getByTestId("my-leave-send").click(); await expect(page.getByTestId("my-leave-notice")).toContainText("Compassionate leave requested");
    await expect(page.getByTestId("my-leave-requests")).toContainText(words); await fits("My leave of a casual"); await shot("my-list"); expect(paid(cas.id, "compassionate")).toBe("false true pending");
    // whoever approves it sees it
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); const asked = sql(`select id from hr.leave_requests where profile_id = '${cas.id}'`);
    await page.goto("/admin/staff/leave?tab=approvals"); await expect(page.getByTestId(`leave-row-${asked}`)).toContainText(words); await page.getByTestId(`leave-approve-${asked}`).click(); await expect(page.getByTestId("leave-decision-dialog")).toContainText(words); await fits("Approve leave"); await shot("approve"); await page.getByTestId("leave-decision-confirm").click(); await expect(page.getByTestId("leave-notice")).toContainText("approved"); expect(paid(cas.id, "compassionate")).toBe("false true approved");
    // Add leave on their own Leave tab
    await page.goto(`/admin/staff/employees/${cas.id}`); await page.getByTestId("employee-tab-leave").click(); await expect(page.getByTestId("person-leave-coming")).toContainText(words); await page.getByTestId("person-leave-other-open").click(); await expect(page.getByTestId("leave-balance-compassionate")).toContainText(`${words}. 2 days each time it is needed`); await expect(page.getByTestId("leave-balance-community_service")).toContainText(words); await expect(page.getByTestId("leave-balance-fdv")).toContainText("10 paid days a year"); await fits("the Leave tab"); await shot("tab");
    const said = page.getByTestId("leave-add-unpaid"), kind = page.getByTestId("leave-add-type"), save = page.getByTestId("leave-add-save"); await page.getByTestId("person-leave-add").click(); await expect(said).toHaveCount(0); await choose(kind, typeId("community_service")); await expect(said).toHaveText(`${words}.`); await page.getByTestId("leave-add-start").fill(days[1]); await fits("Add leave for a casual"); await shot("add-one"); await save.click(); await expect(page.getByTestId("leave-add-results")).toContainText(`${words}.`); expect(paid(cas.id, "community_service")).toBe("false true approved"); await page.keyboard.press("Escape");
    // Add leave for two people: the casual is named, the other is paid
    await page.goto("/admin/staff/leave"); await page.getByTestId("leave-add-open").click(); await choose(kind, typeId("compassionate")); await page.getByTestId("leave-add-start").fill(days[2]); await page.getByTestId("leave-add-search").fill(last); await page.getByTestId(`leave-add-pick-${ful}`).check(); await expect(save).toBeEnabled(); await expect(said).toHaveCount(0); await page.getByTestId("leave-add-search").fill(name); await page.getByTestId(`leave-add-pick-${cas.id}`).check(); await expect(said).toContainText(`${words}: `); await expect(said).not.toContainText(last); await fits("Add leave for two"); await shot("add-two"); await save.click(); await expect(page.getByTestId("leave-add-results").getByRole("status")).toHaveCount(2); expect(paid(ful, "compassionate")).toBe("true false approved"); expect(paid(cas.id, "compassionate")).toBe("false true approved, false true approved"); await page.keyboard.press("Escape");
    // Payroll setup: Unpaid leave is matched, so nothing more is asked for the casual
    linkXero(tenant, [], { leaveTypes: [{ id: "UN", name: "Other Unpaid Leave", isPaid: false, units: "Hours" }] }); await playXero(page, tenant, sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`)); const setup = page.getByTestId("leave-xero-casual-community_service");
    await page.goto("/admin/staff/payroll"); await page.getByTestId("payroll-setup-open").click(); await expect(setup).toHaveText(`${words}. Theirs is not sent until Unpaid leave is matched.`); await choose(page.getByTestId("leave-xero-unpaid"), "UN"); await expect(setup).toHaveText(`${words}. Theirs goes to Xero as Other Unpaid Leave; no match is needed for them here.`); await expect(page.getByTestId("leave-xero-casual-fdv")).toHaveCount(0); await fits("Payroll setup"); await shot("setup");
    sql("update hr.leave_types set xero_leave_type_id = null where code = 'unpaid'"); unlinkXero(before, `'${cas.id}', '${ful}'`, sid);
  });
}

// HR-JOB-FORM-TIDY (owner 2026-12-30): department, job title and manager are searched and picked on the Job form, one place to edit a person, and a last working day.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Job form and last day (${label}): department and title added and used again, location filled in, a manager past 25 people, no Edit employee, last day today, later, changed and cancelled`, async ({ page }) => {
    test.setTimeout(300_000);
    const phone = label === "phone", tag = `${phone ? "p" : "d"}${RUN.toString(36)}`, word = tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)]), last = `Zk${word}`, [ann, ben, tia, adm] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], boss = await createAdmin(`jobform-${label}`), also = await createAdmin(`jobalso-${label}`);
    const now = today(), plus = (n: number) => sql(`select ('${now}'::date + ${n})::text`), words = (d: string) => sql(`select to_char('${d}'::date, 'FMDD Mon YYYY')`), status = (id: string) => sql(`select status from hr.staff_profiles where id = '${id}'`), midnight = (d: string) => `('${d}'::timestamp at time zone public.institution_tz())`;
    const people = [[ann, "Ann"], [ben, "Ben"], [tia, "Tia"], [adm, "Ada"]].map(([id, f]) => `('${id}', '${f}', '${last}', 'zk.${f.toLowerCase()}.${tag}@example.test', 'active', now() - interval '300 days')`).join(", "), course = `zk-${tag}`, batch = randomUUID(), campus = `Zk Campus ${word}`, dept = `Zk Kitchen ${word}`, title = `Zk Porter ${word}`;
    // 31 more active people: the last two have the same name
    const crowd = Array.from({ length: 31 }, (_, i) => `('${randomUUID()}', '${i > 28 ? "Same" : `Man${String.fromCharCode(97 + Math.floor(i / 5))}${String.fromCharCode(97 + (i % 5))}`}', 'Zm${word}', 'zm.${i}.${tag}@example.test', 'active', now() - interval '300 days')`).join(", ");
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, status, created_at) values ${people}, ${crowd}; insert into hr.staff_applications(profile_id) values ('${ann}'), ('${ben}'), ('${tia}'), ('${adm}') on conflict do nothing; insert into hr.employment(profile_id, job_title, employment_type) values ('${ann}', '', 'full_time'), ('${ben}', '', 'full_time'), ('${tia}', 'Trainer', 'full_time'), ('${adm}', '', 'full_time');
      insert into hr.locations(name) values ('${campus}'); insert into public.cms_courses(id, slug) values ('${course}', '${course}'); insert into public.course_intakes(id, course_id, start_date) values ('${batch}', '${course}', '${now}'); insert into public.intake_batches(id, intake_id, course_id, code) values ('${batch}', '${batch}', '${course}', 'ZK${word.slice(-6).toUpperCase()}');
      insert into public.class_sessions(batch_id, intake_id, session_date, start_time, end_time, session_type, trainer_id) select '${batch}', '${batch}', '${now}'::date + n, '09:00', '12:00', 'theory', '${tia}' from unnest(array[2, 9, 16]) n;
      update hr.staff_profiles set auth_user_id = (select auth_user_id from public.cms_users where email = '${also.email}'), email = '${also.email}' where id = '${adm}'`);
    // one division on the desktop; on the phone there are two, so it is asked which one
    const first = sql(`select id from hr.att_divisions where tenant_id = '${rtoOf()}' order by created_at, id limit 1`), linked = sql(`select coalesce(location_id::text, '') from hr.att_divisions where id = '${first}'`), others = sql(`select coalesce(string_agg(quote_literal(id::text), ','), '') from hr.att_divisions where is_active and id <> '${first}'`);
    if (others) sql(`update hr.att_divisions set is_active = false where id in (${others})`); if (phone) sql(`insert into hr.att_divisions(name, state) values ('Zk Second ${word}', 'NSW')`); sql(`update hr.att_divisions set is_active = true, location_id = (select id from hr.locations where name = '${campus}') where id = '${first}'`);
    const shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await takeShot(page, `${process.env.E2E_SHOTS_DIR}/jobform-${name}-${label}.png`); }, fits = (what: string) => fitsAll(page, size, what), job = (id: string, col: string) => sql(`select coalesce(e.${col}::text, '') from hr.employment e where profile_id = '${id}'`);
    try {
      await signInAsAdmin(page, boss.email); await page.setViewportSize(size);
      // the Job form: a department is needed; a new one goes to HR settings at once and fills in the work location
      await page.goto(`/admin/staff/employees/${ann}`); await page.getByTestId("employee-job-edit").click(); const form = page.getByTestId("employee-job-form"), save = form.getByTestId("payroll-save"), box = form.getByTestId("staff-employment-department"); await expect(box).toBeEnabled(); await expect(form.getByText("Find a manager")).toHaveCount(0);
      await save.click(); await expect(form.getByTestId("staff-employment-department-problem")).toHaveText("Choose their department."); expect(job(ann, "department")).toBe("");
      await box.fill(`  ${dept.replace(" ", "  ")}`); const rows = form.getByTestId("staff-employment-department-box").getByRole("option"); await expect(rows.last()).toHaveText(/^Add “Zk/); await shot("add-department"); await rows.last().click();
      if (phone) { await expect(form.getByTestId("staff-employment-department-new-save")).toBeDisabled(); await choose(form.getByTestId("staff-employment-department-new-division"), first); await fits("the new department"); await form.getByTestId("staff-employment-department-new-save").click(); }
      await expect(form.getByTestId("staff-employment-department-value")).toContainText(dept); await expect(form.getByTestId("staff-employment-department-division")).toContainText("Division:"); await expect(form.getByText(/^Filled in from /)).toBeVisible(); expect(sql(`select name from hr.att_departments where hr.name_key(name) = hr.name_key('${dept}')`)).toBe(dept);
      await expect(selectOf(form.getByTestId("staff-employment-location"))).toHaveValue(sql(`select id from hr.locations where name = '${campus}'`));
      // a new title, and the manager: everybody can be found, by name or email, never the person themselves
      const titleBox = form.getByTestId("payroll-jobTitle-box"); await form.getByTestId("payroll-jobTitle").fill(title); await expect(titleBox.getByRole("option").last()).toHaveText(/^Add “Zk/); await titleBox.getByRole("option").last().click(); await expect(form.getByTestId("payroll-jobTitle-value")).toHaveText(title);
      const manager = form.getByTestId("staff-employment-manager"), found = form.getByTestId("staff-employment-manager-box").getByRole("option"); await manager.click(); await expect.poll(() => found.count()).toBeGreaterThan(30); await manager.fill(`Ann ${last}`); await expect(form.getByTestId("staff-employment-manager-box")).toContainText("No matches."); await manager.fill(`zm.28.${tag}`); await expect(found).toHaveCount(1);
      await manager.fill(`same zm${word}`); await expect(found).toHaveCount(2); await expect(found.first()).toContainText(`zm.29.${tag}@example.test`); await expect(found.last()).toContainText(`zm.30.${tag}@example.test`); await fits("two managers with one name"); await shot("manager"); await found.last().click(); await expect(form.getByTestId("staff-employment-manager-value")).toContainText(`zm.30.${tag}@example.test`);
      await fits("the Job form"); await shot("form"); await save.click(); await expect(form).toHaveCount(0); const card = page.getByTestId("employee-job"); for (const text of [title, dept, campus, `Same Zm${word}`]) await expect(card).toContainText(text);
      expect(sql(`select string_agg(starts_on::text || ' ' || (d.name = '${dept}'), ',') from hr.att_people p join hr.att_departments d on d.id = p.department_id where p.profile_id = '${ann}'`), "attendance has it from today, the day of the office it belongs to").toBe(`${sql("select (now() at time zone hr.att_tz(id))::date from hr.att_divisions where tenant_id = '"+rtoOf()+"' and name = 'Melbourne'")} true`);
      // somebody else: the same words with other capitals are the ones in the list, and the location may be another
      await page.goto(`/admin/staff/employees/${ben}`); await page.getByTestId("employee-job-edit").click(); await expect(box).toBeEnabled(); await box.fill(dept.toUpperCase()); await expect(rows).toHaveCount(1); await expect(rows).toContainText(dept); await rows.click(); await form.getByTestId("payroll-jobTitle").fill(title.toLowerCase()); await expect(titleBox.getByRole("option")).toHaveText([title]); await choose(form.getByTestId("staff-employment-location"), ""); await save.click(); await expect(form).toHaveCount(0);
      expect(`${job(ben, "job_title")}|${job(ben, "department")}|${job(ben, "location_id")}`, "typed without picking: still the title in use").toBe(`${title}|${dept}|`);
      // the list: no Edit; make inactive asks the last day, and says what they have after it
      await page.goto("/admin/staff/employees"); await page.getByLabel("Search employees").fill(last); const row = page.getByTestId(`employee-row-${tia}`), more = async () => { await row.getByRole("button", { name: /^Actions for/ }).click(); }; await more(); await expect(page.getByTestId(`staff-status-${tia}`)).toHaveText(/Make inactive/); await expect(page.getByRole("menuitem", { name: /^Edit/ })).toHaveCount(0); await page.getByTestId(`staff-status-${tia}`).click();
      const drawer = page.getByRole("dialog"), day = drawer.getByTestId("last-day"), confirm = drawer.getByTestId("deactivate-confirm"); await expect(day).toHaveValue(""); await expect(confirm).toBeDisabled(); await day.fill(plus(-1)); await expect(drawer.getByTestId("last-day-problem")).toHaveText("The last working day must be today or later."); await expect(confirm).toBeDisabled();
      await day.fill(plus(5)); await expect(drawer.getByTestId("leaving-classes")).toHaveText(`2 classes after this day, the first on ${words(plus(9))}. They show “No trainer” until somebody else is picked.`); await expect(drawer.getByTestId("leaving-nothing")).toBeVisible(); await expect(confirm).toHaveText("Save last day"); await fits("Make inactive"); await shot("inactive"); await confirm.click();
      const line = page.getByTestId(`leaving-${tia}`); await expect(line).toContainText(`Leaving ${words(plus(5))}`); await expect(row).toContainText("Active"); expect(status(tia)).toBe("active"); expect(sql(`select count(*) from public.class_sessions where trainer_id = '${tia}'`)).toBe("3"); await fits("the list with Leaving"); await shot("list");
      // their page: change the day, keep them, set it again; the night after it they are inactive, not a minute before
      await page.goto(`/admin/staff/employees/${tia}`); await expect(line).toContainText(`Leaving ${words(plus(5))}`); await page.getByRole("button", { name: /^More for / }).click(); await expect(page.getByRole("menuitem", { name: /^Edit/ })).toHaveCount(0); await page.keyboard.press("Escape"); await page.getByTestId(`leaving-change-${tia}`).click(); await expect(day).toHaveValue(plus(5)); await day.fill(plus(10)); await expect(drawer.getByTestId("leaving-classes")).toContainText("1 class after this day"); await confirm.click(); await expect(line).toContainText(`Leaving ${words(plus(10))}`); await fits("their page"); await shot("page");
      await page.getByTestId(`leaving-keep-${tia}`).click(); await expect(line).toHaveCount(0); expect(sql(`select hr.staff_last_day_due(${midnight(plus(40))})`)).toBe("0"); expect(status(tia)).toBe("active");
      await page.getByRole("button", { name: /^More for / }).click(); await page.getByTestId("employee-status").click(); await day.fill(plus(3)); await confirm.click(); await expect(line).toContainText(`Leaving ${words(plus(3))}`); sql(`select hr.staff_last_day_due(${midnight(plus(4))} - interval '1 second')`); expect(status(tia), "23:59:59 in Melbourne").toBe("active"); sql(`select hr.staff_last_day_due(${midnight(plus(4))})`); expect(status(tia), "midnight in Melbourne").toBe("inactive");
      expect(sql(`select string_agg((session_date - '${now}'::date)::text, ',' order by session_date) from public.class_sessions where trainer_id = '${tia}'`), "a class before the last day stays theirs only when it is over").not.toContain("9"); await page.reload(); await expect(page.getByTestId("employee-header")).toContainText("Inactive"); await expect(line).toHaveText(`Last day ${words(plus(3))}`);
      // Users & Permissions: the same drawer; today is at once, with the question about the admin access
      await page.goto(`/admin/users?person=s:${adm}`); const panel = page.getByTestId("person-panel"); await expect(panel).toBeVisible(); await fits("the person on Users & Permissions"); await panel.getByTestId("person-inactive").click(); await page.getByTestId("last-day").fill(now); await expect(page.getByTestId("last-day-what")).toContainText("They become inactive as soon as you save."); await expect(page.getByTestId("deactivate-confirm")).toBeDisabled(); await page.getByTestId("also-admin-remove").check(); await shot("users"); await page.getByTestId("deactivate-confirm").click(); await expect(page.getByTestId("deactivate-confirm")).toHaveCount(0); expect(`${status(adm)} ${sql(`select status from public.cms_users where email = '${also.email}'`)}`).toBe("inactive Inactive");
    } finally {
      sql(`set session_replication_role = replica; update hr.att_divisions set location_id = ${linked ? `'${linked}'` : "null"} where id = '${first}'; delete from hr.att_divisions where name = 'Zk Second ${word}'; delete from public.class_sessions where batch_id = '${batch}'; delete from public.intake_batches where id = '${batch}'; delete from public.course_intakes where id = '${batch}'; delete from public.cms_courses where id = '${course}'; delete from hr.staff_profiles where last_name = 'Zm${word}'; update hr.staff_profiles set status = 'inactive' where last_name = '${last}'${others ? `; update hr.att_divisions set is_active = true where id in (${others})` : ""}`);
    }
  });
}

// NEXT-NEVER-SAVES (owner 2026-12-30): "Save must never appear in the same place as Next", and a press or a held key that began on Next never saves or sends, however slow the computer is.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Next never saves (${label}): three quick presses on a slowed-down page in the Payroll form, a job post and an offer letter`, async ({ page }) => {
    test.setTimeout(300_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zs${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, boss = await createAdmin(`next-${label}`), shot = (name: string) => (process.env.E2E_SHOTS_DIR ? `${process.env.E2E_SHOTS_DIR}/next-${name}-${label}.png` : undefined);
    const offered = await staffAt(await signedInClient(boss.email), `next-${label}`, "documents_submitted");
    await signInAsAdmin(page, boss.email); await page.setViewportSize(size);
    // the Payroll form after Add as Active: from step 3 to the last step
    await page.goto("/admin/staff/employees"); await page.getByTestId("employee-add").click(); await page.getByTestId("employee-mode-active").check(); await page.getByTestId("employee-firstName").fill("Sam"); await page.getByTestId("employee-lastName").fill(last); await page.getByTestId("employee-email").fill(`zs.${tag}@example.test`); await page.getByRole("dialog").getByRole("combobox", { name: "Role" }).click(); await page.getByRole("option", { name: /^Trainer/ }).first().click(); await choose(page.getByTestId("employee-job-type-add"), "full_time"); await page.getByTestId("employee-save").click();
    const form = page.getByTestId("payroll-form"), save = page.getByTestId("payroll-save"); await expect(form).toBeVisible(); await form.getByTestId("steps").getByRole("button").nth(1).click(); await choose(page.getByTestId("payroll-payBasis"), "hourly"); await page.getByTestId("payroll-rate").fill("51"); await form.getByTestId("steps").getByRole("button").nth(2).click(); await expect(page.getByTestId("payroll-step-3")).toBeVisible();
    const id = sql(`select id from hr.staff_profiles where last_name = '${last}'`), kept = () => sql(`select (select count(*) from hr.employee_pay where profile_id = '${id}') || '/' || (select count(*) from hr.staff_audit where profile_id = '${id}')`), before = kept(); expect(before).toMatch(/^0\//);
    // the blank bank boxes are said once; the next press goes on
    await page.getByTestId("payroll-next").click(); await expect(page.getByTestId("payroll-step-left").or(page.getByTestId("payroll-step-4")).first()).toBeVisible(); if (await page.getByTestId("payroll-step-4").isVisible()) await page.getByTestId("payroll-back").click();
    await pressNextTooOften(page, page.getByTestId("payroll-next"), save, shot("payroll")); await expect(page.getByTestId("payroll-step-4")).toBeVisible(); expect(kept(), "nothing was saved").toBe(before);
    await save.focus(); await page.keyboard.press("Enter"); await expect.poll(() => sql(`select trim_scale(rate) from hr.employee_pay where profile_id = '${id}'`), "Enter on Save saves").toBe("51");
    // a job post: from Description to Review and post
    const job = `Zs Job ${tag}`, jobs = () => sql(`select count(*) from hr.jobs where title = '${job}'`); await page.goto("/admin/jobs"); await page.getByTestId("job-new").click(); await page.getByTestId("job-title").fill(job); await page.getByTestId("job-location").fill("Melbourne"); await page.getByTestId("job-next").click(); await page.getByTestId("job-description").fill("Work in the kitchen.");
    await pressNextTooOften(page, page.getByTestId("job-next"), page.getByTestId("job-save"), shot("job")); expect(jobs(), "nothing was saved").toBe("0"); await page.getByTestId("job-save").focus(); await page.keyboard.press("Space"); await expect.poll(jobs, "Space on Save saves once").toBe("1");
    // an offer letter: "Show the letter" makes the preview, with Send offer beside it
    const letters = () => sql(`select (select count(*) from hr.staff_offers where profile_id = '${offered.id}') || '/' || (select status from hr.staff_profiles where id = '${offered.id}')`), none = letters(); await page.goto(`/admin/staff/employees/${offered.id}`); await staffAction(page, "send_offer"); await choose(page.getByTestId("offer-letter-template"), sql("select id from hr.sign_templates where category = 'offer_letter' and status = 'active' and deleted_at is null order by created_at limit 1"));
    await pressNextTooOften(page, page.getByTestId("offer-preview-next"), page.getByTestId("offer-send-confirm"), shot("offer")); await expect(page.getByTestId("offer-pdf-preview")).toBeVisible({ timeout: 30_000 }); expect(letters(), "no offer was made or sent").toBe(none);
  });
}
