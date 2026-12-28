import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdmin, resetRateLimits, setHrMailMode, signInAsAdmin, signInThroughTheForm, signOutEverywhere, signedInClient, sql, staffAt, choose, selectOf, applyAsStaff, inDays, linkToken, onboard, pdfFor, staffAdmin, waitForHrMail } from "./support";

/**
 * HRMS (time & attendance, leave, public holidays, pay periods, Xero export) in the browser, against the LOCAL lab only.
 * The seeded schedules start in the future (Nov/Dec 2026), so the suite creates its own schedules anchored in January 2026
 * and puts the test employees on them: the period that holds "today" exists for both. The manager and the employee are two
 * people (a decision on one's own record is refused), and the admin is a CMS admin without a staff record.
 */
test.describe.configure({ mode: "serial" });
test.beforeEach(() => { resetRateLimits(); });
test.afterEach(async () => { await setHrMailMode("ok"); });

const RUN = Date.now();
const FORTNIGHTLY = `E2E Fortnightly ${RUN}`;
const MONTHLY = `E2E Monthly ${RUN}`;
let admin: { email: string }; let adminClient: SupabaseClient;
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
  sql("update hr.att_settings set attendance_on = false"); // these tests use the old clock (ONE-PUNCH: while attendance is off)
  admin = await createAdmin("hrms-admin");
  adminClient = await signedInClient(admin.email);
  manager = await staffAt(adminClient, "hrms-mgr", "active");
  employee = await staffAt(adminClient, "hrms-emp", "active");
  monthlyEmployee = await staffAt(adminClient, "hrms-monthly", "active");
  const fortnightly = await rpc(adminClient, "hr_admin_schedule_save", { p_id: null, p_schedule: { name: FORTNIGHTLY, frequency: "fortnightly", anchorDate: "2026-01-05", payDateOffsetDays: 3 } });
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

test("the HR menu has one Attendance item (its hours tab and the pay schedule keep their old addresses), Leave, Public Holidays and Xero export, and each page loads", async ({ page }) => {
  await signInAsAdmin(page, admin.email);
  await page.goto("/admin/staff/timesheets");
  const sidebar = page.locator("aside").filter({ has: page.getByRole("button", { name: "HR", exact: true }) }).first();
  await expect(page).toHaveURL(/\/admin\/staff\/attendance\?tab=hours$/);
  for (const href of ["/admin/staff/attendance", "/admin/staff/leave", "/admin/staff/holidays", "/admin/staff/xero-export"]) await expect(sidebar.locator(`a[href="${href}"]`)).toHaveCount(1);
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
  await expect(page.getByTestId("holiday-2026-11-03")).toContainText("Melbourne Cup Day");
  await page.goto("/admin/staff/xero-export");
  await expect(page.getByTestId("xero-history")).toBeVisible();
  // Pay setup and leave balances on the employee's page.
  await page.goto(`/admin/staff/employees/${employee.id}?tab=pay`);
  await expect(page.getByTestId("staff-pay-setup")).toContainText(FORTNIGHTLY);
  await expect(page.getByTestId("staff-pay-setup")).toContainText(`XERO-EMP-${RUN}`);
  await expect(page.getByTestId("leave-balance-annual")).toContainText("38.00 h");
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
  const leaveDay = sql(`select min(d)::date::text from generate_series(hr.local_date(now()) + 1, date '${periodEnd}', interval '1 day') d where extract(isodow from d) between 1 and 5 and not hr.is_public_holiday(d::date)`);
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
  const holiday = sql(`select max(d)::date::text from generate_series(hr.local_date(now()) + 1, date '${periodEnd}', interval '1 day') d where extract(isodow from d) between 1 and 5 and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date and h.name not like 'E2E Review Day %')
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
  await page.goto("/admin/staff/xero-export");
  await choose(page.getByTestId("xero-schedule"), { label: FORTNIGHTLY });
  await choose(page.getByTestId("xero-period"), currentPeriodId);
  await expect(page.getByTestId(`xero-employee-${employee.id}`)).toContainText("approved");
  await page.getByTestId("xero-export").click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByTestId("xero-result")).toBeVisible();
  await expect(page.getByTestId("xero-result")).toContainText("Public Holiday");
  await expect(page.getByTestId("xero-result")).toContainText("Annual leave");
  await expect(page.getByTestId("xero-result")).toContainText("Ordinary");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("xero-download").click()]);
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
  await page.goto("/admin/staff/xero-export");
  await choose(page.getByTestId("xero-schedule"), { label: MONTHLY });
  await choose(page.getByTestId("xero-period"), monthlyPeriodId);
  await expect(page.getByTestId(`xero-employee-${monthlyEmployee.id}`)).toContainText("approved");
  await page.getByTestId("xero-export").click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByTestId("xero-result")).toContainText("8.00 h");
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
    insert into hr.time_events(profile_id, kind, at, source, recorded_by) select p.id, k.kind, (d + k.t::time) at time zone 'Australia/Melbourne', 'web', p.id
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
  await page.getByTestId(`fix-${last}`).locator("input[type=time]").last().fill("16:36"); await page.getByTestId(`fix-${last}-reason`).fill("Left through the back door"); await page.getByTestId(`timesheet-fix-${who.Eve}`).click();
  await expect(page.getByTestId(`timesheet-detail-${who.Fay}`)).toBeVisible(); expect(saved("Eve")).toBe("approved 76.00");
  await page.getByTestId("fix-rate-reason").fill("The rate is being agreed"); await page.getByTestId(`timesheet-fix-${who.Fay}`).click(); await expect(page.getByTestId("timesheet-lock")).toBeVisible();
  // changed afterwards: the approval goes
  sql(`insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by) select '${who.Bea}', k, (date '${start}' + 5 + t::time) at time zone 'Australia/Melbourne', 'correction', 'Helped on Saturday', '${who.Bea}' from (values ('punch_in', '10:00'), ('punch_out', '12:00')) x(k, t)`);
  await page.reload(); await expect(state("Bea")).toContainText("Needs a look"); await expect(page.getByTestId("timesheet-lock")).toHaveCount(0);
  await page.getByTestId("review-left").click(); await page.getByTestId(`timesheet-approve-${who.Bea}`).click(); await expect(state("Bea")).toContainText("Approved");
  await page.getByTestId("timesheet-lock").click(); await page.getByTestId("lock-confirm").click(); await expect(page.getByTestId("timesheet-period-status")).toHaveAttribute("data-status", "locked");
  expect(Number(sql(`select count(*) from hr.leave_ledger where period_id = '${pid}' and entry_kind = 'accrual'`))).toBeGreaterThan(0);
  await page.getByRole("button", { name: "More for this period" }).click(); await page.getByTestId("timesheet-unlock").click(); await page.getByRole("dialog").last().getByRole("button", { name: /^Unlock/ }).click();
  await expect(page.getByTestId("timesheet-period-status")).toHaveAttribute("data-status", "open"); expect(sql(`select count(*) from hr.leave_ledger where period_id = '${pid}' and entry_kind = 'accrual'`)).toBe("0");
  sql(`update hr.pay_schedules set is_active = false where id = '${sid}'`);
});

/** A person's details as a pretend Xero would have them: the same as Skyline's, bank and tax too. */
const asXero = (id: string, tfn = "") => `(select hr.xero_here('${id}') || jsonb_build_object('bank', coalesce(b || jsonb_build_object('count', 1, 'number', b->>'accountNumber'), '{"count":0}'::jsonb), 'tax', (hr.xero_here('${id}')->'tax') || jsonb_build_object('scale', 'REGULAR', 'tfn', ${tfn ? `'${tfn}'` : `hr.xero_here('${id}')->'tax'->>'tfnReason'`})) from (select hr.xero_bank_full('${id}') b) x)`;
/** Made-up bank and tax details, so that only what a test is about is missing. */
const bankAndTax = (id: string) => `update hr.staff_profiles set tax_residency = 'resident', tax_free_threshold = 'yes', study_loan = 'no' where id = '${id}'; insert into hr.employee_tax(profile_id, no_number_reason) values ('${id}', 'PENDING') on conflict do nothing; select hr.bank_store('${id}', '{"accountName":"Lab Person","bsb":"062000","accountNumber":"12344321"}', null);`;

// XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): matching, filling, adding, updating and sending on Xero export. The real database decides; the Xero function is played by this test (nothing goes to Xero).
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Xero export (${label}): match, confirm a suggestion, fill details, add to Xero, preview and send, retry what failed`, async ({ page }) => {
    test.setTimeout(300_000);
    const tag = `${label === "phone" ? "P" : "D"}${RUN.toString(36)}`, org = `Demo Company ${tag}`;
    const ids = Object.fromEntries(["Ann", "Ben", "Cat", "Dan", "Twin", "Twin2", "Sal"].map((n) => [n, randomUUID()])) as Record<string, string>, mail = (n: string) => `zx.${n.toLowerCase()}.${tag.toLowerCase()}@example.test`;
    const sid = randomUUID(), pid = randomUUID(), start = sql("select (date_trunc('week', hr.local_date(now())) - interval '28 days')::date"), full = ["Ben", "Cat"];
    const person = (n: string) => `insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values ('${ids[n]}', '${n.replace("2", "")}', 'Zx${tag}', '${mail(n)}', ${full.includes(n) ? `'+614${String(RUN).slice(-6)}${full.indexOf(n)}${label === "phone" ? 1 : 0}'` : "null"}, 'active', ${full.includes(n) ? "'1991-02-03'" : "null"}, ${full.includes(n) ? "'7 Lab St', 'Carlton', 'VIC', '3053', 'Australia'" : "'', '', '', '', ''"});
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${ids[n]}', '${full.includes(n) ? "Trainer" : ""}', 'full_time', ${full.includes(n) ? "'2026-01-05'" : "null"});`;
    sql(`set session_replication_role = replica; ${Object.keys(ids).map(person).join("\n")}
      insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Xero ${tag}', 'fortnightly', '${start}');
      insert into hr.pay_periods(id, schedule_id, start_date, end_date, pay_date, status, locked_at) values ('${pid}', '${sid}', '${start}', date '${start}' + 13, date '${start}' + 16, 'locked', now());
      ${["Ann", "Ben", "Cat", "Sal"].map((n) => `insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${ids[n]}', '${sid}', '${n === "Sal" ? "salary" : "hourly"}', 40, 4); insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by) values ('${pid}', '${ids[n]}', 'approved', '${ids[n]}');
        insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${ids[n]}', 'punch_in', (date '${start}' + 1 + time '09:00') at time zone 'Australia/Melbourne', 'web', '${ids[n]}'), ('${ids[n]}', 'punch_out', (date '${start}' + 1 + time '15:00') at time zone 'Australia/Melbourne', 'web', '${ids[n]}');`).join("\n")}
      ${bankAndTax(ids.Cat)}
      insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero');`);
    const before = sql("select status from public.integration_connections where connector_id = 'xero' limit 1"); sql("set session_replication_role = replica; update public.integration_connections set status = 'connected' where connector_id = 'xero'");
    const json = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`, ask = (q: string) => JSON.parse(sql(`select (${q})::text`)) as Record<string, unknown>;
    const inXero = [{ id: `A${tag}`, firstName: "Ann", lastName: `Zx${tag}`, email: mail("Ann"), status: "ACTIVE", payrollCalendarId: "CAL" }, { id: `B${tag}`, firstName: "Ben", lastName: `Zx${tag}`, email: `other.${mail("Ben")}`, status: "ACTIVE", payrollCalendarId: "CAL" },
      { id: `T${tag}`, firstName: "Twin", lastName: `Zx${tag}`, email: mail("Twin"), status: "ACTIVE", payrollCalendarId: "CAL" }];
    let canAdd = false, tenant = `T-${tag}`, refuseBen = true; const asked: Record<string, unknown>[] = [];
    await page.route("**/functions/v1/xero-push*", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
      const b = route.request().postDataJSON() as Record<string, unknown> & { profileIds?: string[]; fields?: string[] }; asked.push(b);
      const answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
      if (b.action === "sync") {
        const r = ask(`public.hr_xero_sync_store(${json({ tenantId: tenant, tenantName: tenant === `T-${tag}` ? org : `Other ${tag}`, isDemo: true, canAdd, organisations: [{ id: tenant, name: org }], employees: inXero, rates: [{ id: "ORD", name: "Ordinary Hours", type: "ORDINARYTIMEEARNINGS", rateType: "RATEPERUNIT" }, { id: "OT", name: "Overtime Hours", type: "OVERTIMEEARNINGS", rateType: "MULTIPLE" }],
          calendars: [{ id: "CAL", name: "Fortnightly", type: "FORTNIGHTLY", startDate: sql(`select date '${start}' + 28`) }], leaveTypes: [] })})`);
        sql(`select public.hr_xero_details_store(${json([{ id: `A${tag}`, status: "ACTIVE", payrollCalendarId: "CAL", details: { firstName: "Ann", lastName: `Zx${tag}`, email: mail("Ann"), dateOfBirth: "1988-07-06", jobTitle: "Officer", startDate: "2025-03-04", phone: "", address: {} } }])})`);
        return answer({ ok: true, tenantName: org, ...r });
      }
      if (b.action === "add") return answer({ ok: true, results: b.profileIds!.map((id) => { const c = ask(`public.hr_xero_add_claim('${id}', '${tenant}', null)`); if (c.outcome !== "send") return c; sql(`select public.hr_xero_add_finish('${id}', '${tenant}', 'N${id.slice(0, 8)}', ${asXero(id)}, null)`); inXero.push({ id: `N${id.slice(0, 8)}`, firstName: "Cat", lastName: `Zx${tag}`, email: mail("Cat"), status: "ACTIVE", payrollCalendarId: "CAL" }); return { profileId: id, name: c.name, outcome: "added", reason: "Added to Xero and matched." }; }) });
      if (b.action === "update") { sql(`select public.hr_xero_update_finish('${b.profileId}', array[${b.fields!.map((f) => `'${f}'`).join(",")}], ${asXero(b.profileId!)}, null)`); return answer({ ok: true, updated: b.fields!.length }); }
      if (b.action === "preview") return answer({ ok: true, hours: ask(`hr.xero_hours_json('${b.periodId}')`) });
      const claim = ask(`public.hr_xero_timesheets_claim('${b.periodId}', array[${b.profileIds!.map((x) => `'${x}'`).join(",")}]::uuid[], '${tenant}', null)`) as { error?: string; take?: { profileId: string }[] };
      if (claim.error) return answer({ error: claim.error }, 409);
      const done = ask(`public.hr_xero_timesheets_done('${b.periodId}', '${tenant}', ${json(claim.take!.map((x) => (refuseBen && x.profileId === ids.Ben ? { profileId: x.profileId, status: "failed", error: "Xero did not accept it." } : { profileId: x.profileId, status: "sent", timesheetId: `S${x.profileId.slice(0, 8)}`, timesheet: {} })))}, null)`);
      return answer({ ok: true, ...done });
    });
    const status = (n: string) => page.getByTestId(`xero-status-${ids[n]}`), fits = async (what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what} fits the screen`).toBeLessThanOrEqual(size.width);
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto("/admin/staff/xero-export");
    await page.getByTestId("xero-read").click(); await expect(page.getByTestId("xero-organisation")).toHaveText(org);
    // who is who
    await expect(status("Ann")).toContainText("Matched"); await expect(status("Ben")).toContainText("Suggested match"); await expect(status("Cat")).toContainText("Not in Xero"); await expect(status("Dan")).toContainText("Date of birth"); await expect(status("Twin")).toContainText("Choose the match"); await expect(status("Twin2")).toContainText("Choose the match");
    await page.getByTestId("tile-suggested").click(); await expect(page.getByTestId(`xero-person-${ids.Ben}`)).toBeVisible(); await expect(page.getByTestId(`xero-person-${ids.Ann}`)).toHaveCount(0); await page.getByTestId("tile-suggested").click();
    await page.getByTestId(`xero-confirm-${ids.Ben}`).click(); await expect(status("Ben")).toContainText("Matched"); expect(sql(`select matched_by from hr.xero_employee_links where profile_id = '${ids.Ben}'`)).toBe("manual");
    await fits("the staff list"); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xero-list-${label}.png`, fullPage: true });
    // the read-only sign-in: reading works, adding asks for a new sign-in
    await expect(page.getByTestId("xero-sign-in")).toContainText("Sign in to Xero again to allow adding employees"); await expect(page.getByTestId(`xero-add-one-${ids.Cat}`)).toBeDisabled();
    canAdd = true; await page.getByTestId("xero-read").click(); await expect(page.getByTestId("xero-sign-in")).toHaveCount(0);
    for (const [field, value] of [["xero-ordinary", "ORD"], ["xero-overtime", "OT"], ["xero-calendar", "CAL"]]) { await choose(page.getByTestId(field), value); await expect(selectOf(page.getByTestId(field))).toHaveValue(value); }
    // an item used in the other list is shown greyed out, and somebody else's Xero employee is asked about first
    const taken = selectOf(page.getByTestId("xero-overtime")).locator('option[value="ORD"]'); await expect(taken).toHaveText("Ordinary Hours (used for ordinary hours)"); await expect(taken).toHaveJSProperty("disabled", true); await expect(selectOf(page.getByTestId("xero-ordinary")).locator('option[value="OT"]')).toHaveText("Overtime Hours (used for overtime)");
    await choose(page.getByTestId(`xero-map-${ids.Dan}`), `T${tag}`); const same = page.getByRole("dialog", { name: "Is this the same person?" }); await expect(same).toContainText(mail("Dan")); await expect(same).toContainText(mail("Twin")); await same.getByRole("button", { name: "Cancel" }).click(); await expect(same).toHaveCount(0); expect(sql(`select count(*) from hr.xero_employee_links where profile_id = '${ids.Dan}'`)).toBe("0");
    // Xero to Skyline
    await page.getByTestId(`xero-fill-one-${ids.Ann}`).click(); const fill = page.getByTestId("xero-fill"); await expect(fill.getByTestId("xero-fill-dateOfBirth")).toContainText("6 July 1988"); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xero-fill-${label}.png`, fullPage: true });
    await fill.getByTestId("xero-fill-startDate").getByRole("checkbox").uncheck(); await fill.getByTestId("xero-fill-save").click(); await expect(fill).toHaveCount(0);
    await expect.poll(() => sql(`select p.date_of_birth || ' ' || e.job_title || ' ' || coalesce(e.joining_date::text, 'blank') from hr.staff_profiles p join hr.employment e on e.profile_id = p.id where p.id = '${ids.Ann}'`)).toBe("1988-07-06 Officer blank");
    // Skyline to Xero: one is sent, one is skipped with the reason
    await page.getByTestId(`xero-pick-${ids.Cat}`).check(); await page.getByTestId(`xero-pick-${ids.Dan}`).check(); await page.getByTestId("xero-add-chosen").click(); const add = page.getByTestId("xero-add");
    await expect(add.getByTestId(`xero-add-${ids.Cat}`)).toContainText("7 Lab St, Carlton VIC 3053"); await expect(add.getByTestId(`xero-add-${ids.Dan}`)).toContainText("Skipped"); await expect(add).toContainText("Skyline does not keep it"); await expect(add.getByTestId("xero-add-send")).toBeDisabled();
    await add.getByTestId("xero-demo-tick").check(); await add.getByTestId("xero-add-send").click(); await expect(add.getByTestId(`xero-add-${ids.Cat}`)).toContainText("Added to Xero and matched."); expect(asked.filter((a) => a.action === "add").map((a) => a.profileIds)).toEqual([[ids.Cat]]);
    await add.getByRole("button", { name: "Close", exact: true }).last().click(); if (await page.getByTestId("xero-add").count()) await page.getByRole("button", { name: /Leave|Discard|Close without/ }).first().click();
    await expect(add).toHaveCount(0); await expect(status("Cat")).toContainText("Matched");
    sql(`update hr.employment set job_title = 'Senior trainer' where profile_id = '${ids.Cat}'`); await page.getByTestId("xero-read").click(); await expect(status("Cat")).toContainText("Different in Xero"); await page.getByTestId(`xero-update-one-${ids.Cat}`).click(); const update = page.getByTestId("xero-update");
    await expect(update.getByTestId("xero-update-jobTitle")).toContainText("Senior trainer"); await update.getByTestId("xero-demo-tick").check(); await update.getByTestId("xero-update-send").click(); await expect(update).toHaveCount(0); await expect(status("Cat")).toContainText("Matched");
    // approved hours: two days of a locked fortnight, salaried staff left out
    await choose(page.getByTestId("xero-schedule"), sid); await choose(page.getByTestId("xero-period"), pid); const hours = (n: string) => page.getByTestId(`xero-hours-state-${ids[n]}`);
    await expect(hours("Sal")).toContainText("Paid by salary in Xero, no timesheet sent"); await expect(hours("Ann")).toContainText("Ready"); await expect(page.getByTestId("xero-block")).toHaveCount(0); await fits("the hours"); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xero-hours-${label}.png`, fullPage: true });
    await page.getByTestId("xero-send-open").click(); const send = page.getByTestId("xero-send-drawer"); await expect(send.getByTestId(`xero-going-${ids.Ann}`)).toContainText("6.00 h"); await expect(send.getByTestId(`xero-going-${ids.Sal}`)).toHaveCount(0); await expect(send.getByTestId("xero-send-total")).toContainText("18.00 h for 3 people");
    await expect(send.getByTestId("xero-send-now")).toBeDisabled(); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xero-send-${label}.png`, fullPage: true }); await send.getByTestId("xero-demo-tick").check(); await send.getByTestId("xero-send-now").click(); await expect(send).toHaveCount(0);
    await expect(hours("Ann")).toContainText("Sent as draft"); await expect(hours("Ben")).toContainText("Xero did not accept it."); await expect(page.getByTestId("xero-link").getByText(`${org}:`).first()).toContainText("2 timesheets"); refuseBen = false;
    await expect(page.getByTestId("xero-send-open")).toHaveText("Retry not sent (1)"); await page.getByTestId("xero-send-open").click(); await expect(send.getByTestId(`xero-going-${ids.Ann}`)).toHaveCount(0); await send.getByTestId("xero-demo-tick").check(); await send.getByTestId("xero-send-now").click(); await expect(hours("Ben")).toContainText("Sent as draft");
    await expect(page.getByTestId("xero-send-open")).toBeDisabled(); expect(sql(`select string_agg(status, ',') || ' ' || (select status from hr.pay_periods where id = '${pid}') from hr.xero_timesheets where period_id = '${pid}'`), "a demo company leaves the period open for the real one").toBe("sent,sent,sent locked");
    // another organisation: nothing carries over
    tenant = `U-${tag}`; inXero.length = 0; await page.getByTestId("xero-read").click(); await expect(page.getByTestId("xero-org-change")).toContainText(`it was ${org}`); await expect(selectOf(page.getByTestId("xero-ordinary"))).toHaveValue(""); expect(sql(`select count(*) from hr.xero_employee_links where profile_id = '${ids.Cat}'`)).toBe("0");
    await page.getByTestId("xero-org-seen").click(); await expect(page.getByTestId("xero-org-change")).toHaveCount(0);
    sql(`set session_replication_role = replica; update public.integration_connections set status = '${before}' where connector_id = 'xero'; update hr.pay_schedules set is_active = false where id = '${sid}'; update hr.staff_profiles set status = 'inactive' where id in (${Object.values(ids).map((i) => `'${i}'`).join(", ")});
      update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id; delete from hr.xero_employee_links where profile_id in (${Object.values(ids).map((i) => `'${i}'`).join(", ")}); delete from hr.xero_employees where true;`);
  });
}

// XERO-PAY-SYNC (owner 2026-12-28): pay from Xero on the person's page, a pay change with and without Xero, the start date, and a new employee with what is missing asked for. The Xero function is played by this test.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Xero pay (${label}): pay from Xero, save here or in Xero, start date, a new employee with missing details, Not now`, async ({ page }) => {
    test.setTimeout(240_000);
    const tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zp${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, id = randomUUID(), sid = randomUUID(), tenant = `P-${tag}`, email = `zp.pat.${tag}@example.test`, xid = `X${tag}`, json = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`, ask = (q: string) => JSON.parse(sql(`select (${q})::text`)) as Record<string, unknown>;
    const mine = `select '${id}'::uuid union select id from hr.staff_profiles where last_name = '${last}'`;
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values ('${id}', 'Pat', '${last}', '${email}', '+614${String(RUN).slice(-6)}${label === "phone" ? 81 : 80}', 'active', '1991-02-03', '7 Lab St', 'Carlton', 'VIC', '3053', 'Australia');
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${id}', 'Trainer', 'full_time', '2026-01-05'); insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Pay ${tag}', 'fortnightly', '2026-01-05');
      insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${id}', '${sid}', 'hourly', 60, 38);
      insert into hr.time_events(profile_id, kind, at, source, recorded_by) values ('${id}', 'punch_in', '2026-03-02 09:00 Australia/Melbourne', 'web', '${id}'), ('${id}', 'punch_out', '2026-03-02 15:00 Australia/Melbourne', 'web', '${id}');
      insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero');`);
    const before = sql("select status from public.integration_connections where connector_id = 'xero' limit 1"); sql("set session_replication_role = replica; update public.integration_connections set status = 'connected' where connector_id = 'xero'");
    ask(`public.hr_xero_sync_store(${json({ tenantId: tenant, tenantName: `Demo Company ${tag}`, isDemo: true, canAdd: true, organisations: [{ id: tenant, name: "Demo" }], employees: [{ id: xid, firstName: "Pat", lastName: last, email, status: "ACTIVE", payrollCalendarId: "CAL" }],
      rates: [{ id: "ORD", name: "Ordinary Hours", type: "ORDINARYTIMEEARNINGS", rateType: "RATEPERUNIT" }], calendars: [{ id: "CAL", name: "Fortnightly", type: "FORTNIGHTLY", startDate: "2026-01-05" }], leaveTypes: [] })})`);
    sql("update hr.xero_link set earnings_rate_id = 'ORD', payroll_calendar_id = 'CAL' where id");
    const store = (pay: string, start = "2026-01-05") => sql(`select public.hr_xero_details_store(jsonb_build_array(jsonb_build_object('id', '${xid}', 'status', 'ACTIVE', 'payrollCalendarId', 'CAL', 'details', ${asXero(id)} || ${json({ startDate: start, pay: { kind: "hourly", amount: pay, hoursWeek: "" } })})))`);
    let pay = "50.00", start = "2026-01-05", refuse = true; store(pay); const asked: (Record<string, unknown> & { seen?: Record<string, string> })[] = [];
    await page.route("**/functions/v1/xero-push*", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
      const b = route.request().postDataJSON() as Record<string, unknown> & { fields?: string[]; seen?: Record<string, string>; profileIds?: string[] }; asked.push(b);
      const answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
      if (b.action === "add") return answer({ ok: true, results: b.profileIds!.map((p) => { const c = ask(`public.hr_xero_add_claim('${p}', '${tenant}', null)`); if (c.outcome !== "send") return c; sql(`select public.hr_xero_add_finish('${p}', '${tenant}', 'N${p.slice(0, 8)}', ${asXero(p)}, null)`);
        return { profileId: p, name: c.name, outcome: "added", reason: "Added to Xero and matched.", checklist: [{ label: "Name", state: "arrived" }, { label: "Pay", state: "arrived" }, { label: "Income type", state: "blank" }] }; }) });
      const fields = `array[${b.fields!.map((x) => `'${x}'`).join(",")}]`, claim = ask(`public.hr_xero_update_claim('${id}', '${tenant}', ${fields}, null)`); if (claim.outcome !== "send") return answer({ error: claim.reason, code: claim.outcome }, 409);
      if (refuse) { sql(`select public.hr_xero_update_failed('${id}', '${tenant}', ${fields}, 'Xero did not accept the change.', null)`); return answer({ error: "Xero did not accept the change." }, 502); }
      if (b.fields!.includes("pay")) pay = sql(`select hr.xero_here('${id}')->'pay'->>'amount'`); if (b.fields!.includes("startDate")) start = sql(`select hr.xero_here('${id}')->>'startDate'`);
      sql(`select public.hr_xero_update_finish('${id}', ${fields}, ${asXero(id)} || ${json({ startDate: start, pay: { kind: "hourly", amount: pay, hoursWeek: "" } })}, null)`); return answer({ ok: true, updated: b.fields!.length });
    });
    const fits = async (what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what} fits the screen`).toBeLessThanOrEqual(size.width), shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xeropay-${name}-${label}.png` }); };
    const rate = () => sql(`select rate::text from hr.employee_pay where profile_id = '${id}'`);
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto(`/admin/staff/employees/${id}?tab=pay`);
    // the pay shown is Xero's, with its read time, and both amounts when they differ
    const current = page.getByTestId("staff-pay-current"); await expect(current).toContainText("Hourly $50.00"); await expect(current).toContainText("From Xero, read"); await expect(page.getByTestId("staff-pay-differs")).toContainText("Hourly $60.00"); await fits("the pay setup"); await shot("card");
    // saved here only: nothing goes to Xero
    await page.getByTestId("staff-pay-edit").click(); await expect(page.getByTestId("xero-offer")).toHaveCount(0); await page.getByTestId("staff-pay-rate").fill("65"); const offer = page.getByTestId("xero-offer"); await expect(offer).toContainText("Xero now Hourly $50.00, new Hourly $65.00."); await expect(page.getByTestId("xero-pay-warning")).toContainText("A pay run already started may keep the old rate.");
    await expect(page.getByTestId("staff-pay-save-xero")).toBeDisabled(); await shot("offer"); await expect(page.getByTestId("staff-pay-save")).toHaveText("Save here only"); await page.getByTestId("staff-pay-save").click(); await expect(page.getByTestId("staff-pay-dialog")).toHaveCount(0); expect(Number(rate())).toBe(65); expect(asked).toHaveLength(0); await expect(current).toContainText("Hourly $50.00");
    // saved here and refused by Xero: never shown as done, then Retry
    await page.getByTestId("staff-pay-edit").click(); await page.getByTestId("staff-pay-rate").fill("70"); await page.getByTestId("xero-demo-tick").check(); await page.getByTestId("staff-pay-save-xero").click(); await expect(page.getByTestId("xero-offer-failed")).toContainText("Not updated in Xero yet. Xero did not accept the change."); expect(Number(rate())).toBe(70); expect(asked.at(-1)!.seen).toEqual({ pay: "Hourly $50.00" }); await expect(page.getByTestId("staff-pay-save-xero")).toHaveText("Retry"); await shot("refused");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click(); await expect(page.getByTestId("staff-pay-dialog")).toHaveCount(0); await expect(page.getByTestId("staff-xero-pending")).toContainText("Not updated in Xero yet"); refuse = false;
    await page.getByTestId("staff-xero-retry").click(); const update = page.getByTestId("xero-update"); await expect(update.getByTestId("xero-update-pay")).toContainText("Hourly $70.00"); await update.getByTestId("xero-demo-tick").check(); await update.getByTestId("xero-update-send").click(); await expect(update).toHaveCount(0); await expect(current).toContainText("Hourly $70.00"); await expect(page.getByTestId("staff-xero-pending")).toHaveCount(0); await expect(page.getByTestId("staff-pay-differs")).toHaveCount(0);
    // Xero changed there: its amount can be taken instead
    store("72.00"); await page.goto(`/admin/staff/employees/${id}?tab=pay`); await page.getByTestId("staff-pay-take").click(); const fill = page.getByTestId("xero-fill"); await fill.getByTestId("xero-fill-pay").getByRole("radio").nth(1).check(); await fill.getByTestId("xero-fill-save").click(); await expect(fill).toHaveCount(0); await expect.poll(() => Number(rate())).toBe(72);
    // the start date: a reason, the hours before it said first, and Xero too
    pay = "72.00"; await page.goto(`/admin/staff/employees/${id}`); await page.getByTestId("employee-employment-edit").click(); await page.getByTestId("staff-start-date").fill("2026-06-01"); await expect(page.getByTestId("staff-employment-save")).toBeDisabled(); await page.getByTestId("staff-start-reason").fill("Typed wrong before"); await expect(page.getByTestId("xero-offer")).toContainText("Xero now 5 Jan 2026, new 1 June 2026.");
    await page.getByTestId("xero-demo-tick").check(); await page.getByTestId("staff-employment-save-xero").click(); await expect(page.getByTestId("staff-start-warning")).toContainText("Hours are already recorded from 2 Mar 2026"); await shot("start"); expect(sql(`select joining_date from hr.employment where profile_id = '${id}'`)).toBe("2026-01-05");
    await page.getByTestId("staff-employment-save-xero").click(); await expect(page.getByTestId("staff-employment-dialog")).toHaveCount(0); expect(sql(`select joining_date from hr.employment where profile_id = '${id}'`)).toBe("2026-06-01"); expect(start).toBe("2026-06-01"); expect(sql(`select detail->>'reason' from hr.staff_audit where profile_id = '${id}' and action = 'start_date_changed'`)).toBe("Typed wrong before");
    // a new employee: Yes, with everything that is missing asked for there and then
    const add = async (first: string) => { await page.goto("/admin/staff/employees"); await page.getByTestId("employee-add").click(); await page.getByTestId("employee-mode-active").check(); await page.getByTestId("employee-firstName").fill(first); await page.getByTestId("employee-lastName").fill(last); await page.getByTestId("employee-email").fill(`zp.${first.toLowerCase()}.${tag}@example.test`);
      await page.getByRole("dialog").getByRole("combobox", { name: "Role" }).click(); await page.getByRole("option", { name: /^Trainer/ }).first().click(); await page.getByTestId("employee-save").click(); await expect(page.getByTestId("xero-new-ask")).toContainText(first); return sql(`select id from hr.staff_profiles where last_name = '${last}' and first_name = '${first}'`); };
    const yes = await add("Yara"); await shot("ask"); await page.getByTestId("xero-new-yes").click(); await page.getByTestId("xero-demo-tick").check(); await page.getByTestId("xero-new-send").click();
    for (const [field, says] of [["phone", "Enter their phone number."], ["dateOfBirth", "Enter their date of birth."], ["line1", "Enter the street address."], ["postcode", "Enter the 4-digit postcode."], ["startDate", "Enter the start date."], ["jobTitle", "Enter the job title."], ["payScheduleId", "Choose the pay schedule."], ["payBasis", "Choose hourly or salary."], ["rate", "Enter the hourly rate, for example 38.50."]]) await expect(page.getByTestId(`xero-new-error-${field}`)).toHaveText(says);
    expect(asked.some((a) => a.action === "add")).toBe(false); await fits("the missing details"); await shot("missing");
    await page.locator("#xero-new-phone").fill(`04${String(RUN).slice(-6)}${label === "phone" ? 91 : 90}`); for (const [field, value] of [["dateOfBirth", "1994-04-05"], ["startDate", "2026-12-14"], ["line1", "9 New St"], ["suburb", "Coburg"], ["postcode", "3058"], ["jobTitle", "Trainer"], ["hoursWeek", "38"]]) await page.getByTestId(`xero-new-${field}`).fill(value);
    await choose(page.getByTestId("xero-new-state"), "VIC"); await choose(page.getByTestId("xero-new-payScheduleId"), sid); await choose(page.getByTestId("xero-new-payBasis"), "salary"); await page.getByTestId("xero-new-rate").fill("85000");
    for (const [field, value] of [["accountName", `Yara ${last}`], ["bsb", "062-000"], ["accountNumber", "12344321"]]) await page.getByTestId(`xero-new-${field}`).fill(value); for (const [field, value] of [["taxResidency", "resident"], ["taxThreshold", "yes"], ["studyLoan", "no"], ["tfn", "PENDING"]]) await choose(page.getByTestId(`tax-${field}`), value); if (await page.getByTestId("tax-jobType").count()) await choose(page.getByTestId("tax-jobType"), "full_time");
    await page.getByTestId("xero-new-send").click();
    await expect(page.getByTestId("xero-new-checklist")).toContainText("Still blank in Xero"); await expect(page.getByTestId("xero-new-payroll")).toContainText("Super fund"); await expect(page.getByTestId("xero-new-payroll")).not.toContainText("Tax file number"); await shot("done"); expect(sql(`select p.address_state || ' ' || e.job_title || ' ' || y.pay_basis || ' ' || trim_scale(y.rate) || ' ' || (select x.details->'pay'->>'amount' from hr.xero_employees x where x.xero_employee_id = hr.xero_id(p.id)) from hr.staff_profiles p join hr.employment e on e.profile_id = p.id join hr.employee_pay y on y.profile_id = p.id where p.id = '${yes}'`)).toBe("VIC Trainer salary 85000 85000.00");
    await page.getByTestId("xero-new-close").click(); await expect(page).toHaveURL(new RegExp(yes)); await expect(page.getByTestId("staff-xero-none")).toHaveCount(0);
    // Not now: added in Skyline, and their page and Xero export say so
    const no = await add("Nico"); await page.getByTestId("xero-new-later").click(); await expect(page).toHaveURL(new RegExp(no)); await expect(page.getByTestId("staff-xero-none")).toContainText("Payroll details missing"); await expect(page.getByTestId("staff-xero-none")).toContainText("BSB"); await fits("the person's page"); await shot("none"); await page.getByTestId("staff-xero-add").click(); await expect(page.getByTestId("xero-new-form")).toBeVisible(); await page.getByTestId("xero-new-later").click();
    await page.goto("/admin/staff/xero-export"); await page.getByTestId(`xero-complete-${no}`).click(); await expect(page.getByTestId("xero-new-form")).toContainText("Xero still needs"); await expect(page).toHaveURL(/xero-export/);
    sql(`set session_replication_role = replica; update public.integration_connections set status = '${before}' where connector_id = 'xero'; update hr.pay_schedules set is_active = false where id = '${sid}'; delete from hr.xero_employee_links where profile_id in (${mine}); update hr.staff_profiles set status = 'inactive' where id in (${mine}); update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id; delete from hr.xero_employees where true;`);
  });
}

test("Xero after activating somebody from onboarding: the same drawer asks, and Not now leaves them Not in Xero", async ({ page }) => {
  test.setTimeout(180_000);
  const who = await staffAt(adminClient, "xero-act", "offer_signed"), tenant = `Q-${RUN}`, before = sql("select coalesce((select status from public.integration_connections where connector_id = 'xero' limit 1), 'none')");
  sql(`set session_replication_role = replica; insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero'); update public.integration_connections set status = 'connected' where connector_id = 'xero'`);
  sql(`select public.hr_xero_sync_store('${JSON.stringify({ tenantId: tenant, tenantName: "Demo Company", isDemo: true, canAdd: true, organisations: [{ id: tenant, name: "Demo" }], employees: [], rates: [], calendars: [], leaveTypes: [] })}'::jsonb)`);
  // the activation itself is tested in staff-admin.spec: here its answer for somebody who has a password already
  await page.route("**/functions/v1/staff-admin*", async (route) => {
    if (route.request().method() !== "POST" || (route.request().postDataJSON() as { action?: string }).action !== "activate") return route.continue();
    sql(`set session_replication_role = replica; update hr.staff_profiles set status = 'active' where id = '${who.id}'`); await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ ok: true, activated: true }) });
  });
  await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.goto(`/admin/staff/employees/${who.id}`); await page.getByTestId("staff-action-activate").click(); await page.getByTestId("staff-joining-date").fill(today()); await page.getByTestId("staff-decision-confirm").click();
  await expect(page.getByTestId("xero-new-ask")).toBeVisible(); await expect(page.getByRole("dialog")).toHaveCount(1); await page.getByTestId("xero-new-yes").click(); await expect(page.getByTestId("xero-new-blocked")).toContainText("Choose the payroll calendar on Xero export first."); await page.getByTestId("xero-new-later").click(); await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("staff-xero-none")).toContainText("Payroll details missing");
  sql(`set session_replication_role = replica; update public.integration_connections set status = '${before === "none" ? "disabled" : before}' where connector_id = 'xero'; update hr.staff_profiles set status = 'inactive' where id = '${who.id}'; update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id`);
});

// XERO-BANK-TAX (owner 2026-12-28): bank and tax asked for before somebody goes to Xero, a refused part retried, bank and tax changed for somebody in Xero. Made-up details; the Xero function is played by this test.
for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Xero bank and tax (${label}): asked before adding, refused bank and Retry, bank and tax changes, the tax file number is never kept`, async ({ page }) => {
    test.setTimeout(240_000);
    const TFN = "123456782", tag = `${label === "phone" ? "p" : "d"}${RUN.toString(36)}`, last = `Zb${tag.replace(/\d/g, (d) => "ghijklmnop"[Number(d)])}`, id = randomUUID(), sid = randomUUID(), tenant = `B-${tag}`, json = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`, ask = (q: string) => JSON.parse(sql(`select (${q})::text`)) as Record<string, unknown>;
    sql(`set session_replication_role = replica; insert into hr.staff_profiles(id, first_name, last_name, email, phone_e164, status, date_of_birth, address_street, address_suburb, address_state, address_postcode, address_country) values ('${id}', 'Bea', '${last}', 'zb.bea.${tag}@example.test', '+614${String(RUN).slice(-6)}${label === "phone" ? 71 : 70}', 'active', '1991-02-03', '7 Lab St', 'Carlton', 'VIC', '3053', 'Australia');
      insert into hr.employment(profile_id, job_title, employment_type, joining_date) values ('${id}', 'Trainer', 'casual', '2026-01-05'); insert into hr.pay_schedules(id, name, frequency, anchor_date) values ('${sid}', 'E2E Bank ${tag}', 'fortnightly', '2026-01-05'); insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values ('${id}', '${sid}', 'hourly', 60, 38);
      insert into public.integration_connections(connector_id, status) select 'xero', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'xero');`);
    const before = sql("select status from public.integration_connections where connector_id = 'xero' limit 1"); sql("set session_replication_role = replica; update public.integration_connections set status = 'connected' where connector_id = 'xero'");
    ask(`public.hr_xero_sync_store(${json({ tenantId: tenant, tenantName: `Demo Company ${tag}`, isDemo: true, canAdd: true, organisations: [{ id: tenant, name: "Demo" }], employees: [], rates: [{ id: "ORD", name: "Ordinary Hours", type: "ORDINARYTIMEEARNINGS", rateType: "RATEPERUNIT" }], calendars: [{ id: "CAL", name: "Fortnightly", type: "FORTNIGHTLY", startDate: "2026-01-05" }], leaveTypes: [] })})`);
    sql("update hr.xero_link set earnings_rate_id = 'ORD', payroll_calendar_id = 'CAL' where id");
    let refuse = ""; const asked: { action: string; fields?: string[]; seen?: Record<string, string>; taxFileNumber?: string }[] = [], by = sql(`select auth_user_id from public.cms_users where email = '${admin.email}'`);
    await page.route("**/functions/v1/xero-push*", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
      const b = route.request().postDataJSON() as (typeof asked)[number]; asked.push(b); const typed = !!b.taxFileNumber, answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
      if (b.action === "add") {
        const c = ask(`public.hr_xero_add_claim('${id}', '${tenant}', '${by}', ${typed})`); if (c.outcome !== "send") return answer({ ok: true, results: [c] });
        sql(`select public.hr_xero_add_finish('${id}', '${tenant}', 'N${tag}', ${asXero(id, typed ? "number" : "")} || '{"bank":{"count":0}}', '${by}', ${typed})`); sql(`select public.hr_xero_update_failed('${id}', '${tenant}', array['bank'], 'Xero did not take the bank account.', '${by}')`);
        return answer({ ok: true, results: [{ profileId: id, name: c.name, outcome: "added", reason: "Added to Xero and matched. Xero did not take the bank account.", left: ["bank"], checklist: [{ label: "Name", state: "arrived" }, { label: "Bank account", state: "blank", field: "bank" }, { label: "Tax details", state: "arrived", field: "tax" }, { label: "Tax file number", state: "arrived", field: "tfn" }] }] });
      }
      const fields = `array[${b.fields!.map((x) => `'${x}'`).join(",")}]`, claim = ask(`public.hr_xero_update_claim('${id}', '${tenant}', ${fields}, '${by}')`); if (claim.outcome !== "send") return answer({ error: claim.reason, code: claim.outcome }, 409);
      if (refuse) { sql(`select public.hr_xero_update_failed('${id}', '${tenant}', ${fields}, '${refuse}', '${by}')`); return answer({ error: refuse }, 409); }
      sql(`select public.hr_xero_update_finish('${id}', ${fields}, ${asXero(id, "number")}, '${by}', ${typed})`); return answer({ ok: true, updated: b.fields!.length });
    });
    const fits = async (what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth), `${what} fits the screen`).toBeLessThanOrEqual(size.width), shot = async (name: string) => { if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/xerobank-${name}-${label}.png` }); };
    const nowhere = async () => { expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.body.innerText, [...document.querySelectorAll("input")].map((i) => i.value)]))).not.toMatch(/123\D?456\D?782/); };
    await signOutEverywhere(page); await signInAsAdmin(page, admin.email); await page.setViewportSize(size); await page.goto(`/admin/staff/employees/${id}?tab=pay`);
    // what is missing is named; every field says its own error; nothing goes
    const note = page.getByTestId("staff-xero-none"); await expect(note).toContainText("Payroll details missing"); await expect(note).toContainText("bank account name, BSB, bank account number, resident for tax"); await fits("the page"); await shot("page");
    await page.getByTestId("staff-xero-add").click(); await page.getByTestId("xero-demo-tick").check(); for (const k of ["taxResidency", "taxThreshold", "studyLoan", "tfn"]) await expect(selectOf(page.getByTestId(`tax-${k}`)), "no answer is chosen beforehand").toHaveValue(""); await expect(page.getByTestId("tax-jobType")).toHaveCount(0); await expect(page.getByTestId("xero-new-statementText")).toHaveValue("SLIT Pay");
    await page.getByTestId("xero-new-send").click(); for (const [field, says] of [["accountName", "Enter the account name."], ["bsb", "The BSB must be 6 digits, for example 062-000."], ["accountNumber", "The account number must be 4 to 10 digits."]]) await expect(page.getByTestId(`xero-new-error-${field}`)).toHaveText(says);
    for (const [field, says] of [["taxResidency", "Choose Australian resident or foreign resident."], ["taxThreshold", "Say whether they claim the tax-free threshold."], ["studyLoan", "Say whether they have a study or training loan."], ["tfn", "Choose whether they gave a tax file number, or why there is none."]]) await expect(page.getByTestId(`tax-error-${field}`)).toHaveText(says); expect(asked).toHaveLength(0); await fits("the questions"); await shot("missing");
    for (const [field, value] of [["accountName", `Bea ${last}`], ["bsb", "062-000"], ["accountNumber", "9876 5432"]]) await page.getByTestId(`xero-new-${field}`).fill(value);
    await choose(page.getByTestId("tax-taxResidency"), "foreign"); await expect(page.getByTestId("xero-new-tax")).toContainText("A foreign resident cannot claim it."); await choose(page.getByTestId("tax-taxResidency"), "resident"); await choose(page.getByTestId("tax-taxThreshold"), "yes"); await choose(page.getByTestId("tax-studyLoan"), "no"); await choose(page.getByTestId("tax-tfn"), "number");
    const number = page.getByTestId("tfn-input"); await expect(number).toHaveAttribute("autocomplete", "off"); expect(await number.evaluate((e) => getComputedStyle(e).getPropertyValue("-webkit-text-security"))).toBe("disc"); await expect(page.getByTestId("xero-new-tax")).toContainText("Goes to Xero only. Skyline does not keep it.");
    await number.fill("123456789"); await page.getByTestId("xero-new-send").click(); await expect(page.getByTestId("tfn-error")).toContainText("not a real tax file number"); expect(asked).toHaveLength(0); await number.fill("123 456 782"); await shot("filled"); await page.getByTestId("xero-new-send").click();
    // Xero took the person without the bank account: named, and only that is sent again
    await expect(page.getByTestId("xero-new-checklist")).toContainText("Still blank in Xero"); await expect(page.getByTestId("xero-new-left")).toContainText("Not in Xero yet: bank account."); expect(asked[0].taxFileNumber?.replace(/\D/g, "")).toBe(TFN); await nowhere(); await fits("the result"); await shot("left"); await page.getByTestId("xero-new-retry").click(); await expect(page.getByTestId("xero-new-left")).toHaveCount(0); expect(asked.filter((a) => a.action === "add")).toHaveLength(1); expect([asked.at(-1)!.fields, asked.at(-1)!.taxFileNumber]).toEqual([["bank"], undefined]);
    await page.getByTestId("xero-new-close").click(); await expect(page.getByTestId("tax-now-tfn")).toContainText("Given to Xero"); await expect(page.getByTestId("tax-now-tfn")).toContainText("by "); await expect(page.getByTestId("bank-account-number")).toContainText("5432"); await expect(page.getByTestId("bank-xero")).toHaveCount(0);
    // bank changed: refused because of a draft pay run, saved here, then Retry
    refuse = "They are in a draft pay run in Xero. Post or delete it, or take them out of it, then retry."; await page.getByTestId("bank-edit").click(); for (const [field, value] of [["accountName", `Bea ${last}`], ["bsb", "063111"], ["accountNumber", "55554321"]]) await page.getByRole("dialog").getByTestId(`bank-${field}`).fill(value); await expect(page.getByTestId("xero-offer")).toContainText("Xero now Account ending 432, new Account ending 321."); await expect(page.getByTestId("bank-save")).toHaveText("Save here only"); await expect(page.getByTestId("bank-save-xero")).toBeDisabled(); await page.getByTestId("xero-demo-tick").check(); await shot("bank"); await page.getByTestId("bank-save-xero").click();
    await expect(page.getByTestId("xero-offer-failed")).toContainText("Not updated in Xero yet. They are in a draft pay run in Xero. Post or delete it, or take them out of it, then retry."); await expect(page.getByTestId("bank-save-xero")).toHaveText("Retry"); await expect(page.getByTestId("bank-accountNumber")).toHaveValue(""); expect(asked.at(-1)!.seen).toEqual({ bank: "Account ending 432" }); refuse = ""; await page.getByTestId("bank-save-xero").click(); await expect(page.getByTestId("bank-save-xero")).toHaveCount(0); await expect(page.getByTestId("bank-xero")).toHaveCount(0);
    expect(sql(`select detail::text from hr.staff_audit where profile_id = '${id}' and action = 'bank_saved' order by id desc limit 1`)).toBe('{"to": "BSB 06••••, account ending 321", "from": "BSB 06••••, account ending 432"}');
    // tax: here only, then the update from the card; then another tax file number
    await page.getByTestId("tax-edit").click(); await choose(page.getByTestId("tax-studyLoan"), "yes"); await expect(page.getByTestId("xero-offer")).toContainText("has a study or training loan"); await shot("tax"); await page.getByTestId("tax-save").click(); await expect(page.getByTestId("tax-now-loan")).toHaveText("Yes"); await expect(page.getByTestId("tax-xero")).toContainText("Not updated in Xero yet."); await fits("the pay tab"); await page.getByTestId("tax-xero-update").click(); const update = page.getByTestId("xero-update"); await expect(update.getByTestId("xero-update-tax")).toBeVisible(); await update.getByTestId("xero-demo-tick").check(); await update.getByTestId("xero-update-send").click(); await expect(update).toHaveCount(0); await expect(page.getByTestId("tax-xero")).toHaveCount(0);
    await page.getByTestId("tax-edit").click(); await choose(page.getByTestId("tax-tfn"), "number"); await expect(page.getByTestId("tax-save")).toBeDisabled(); await page.getByTestId("tfn-input").fill(TFN); await page.getByTestId("xero-demo-tick").check(); refuse = "Xero did not accept the change."; await page.getByTestId("tax-save-xero").click(); await expect(page.getByTestId("tax-dialog")).toContainText("Type the tax file number again"); await expect(page.getByTestId("tfn-input")).toHaveValue(""); await nowhere(); refuse = ""; await page.getByTestId("tfn-input").fill(TFN); await page.getByTestId("tax-save-xero").click(); await expect(page.getByTestId("tax-dialog")).toHaveCount(0); expect(asked.at(-1)!.fields).toEqual(["tfn"]); await nowhere();
    expect(sql(`select count(*) from hr.staff_audit where profile_id = '${id}' and detail::text like '%${TFN}%'`)).toBe("0"); expect(sql(`select count(*) from hr.staff_audit where profile_id = '${id}' and action = 'xero_tfn_given'`)).toBe("2");
    sql(`set session_replication_role = replica; update public.integration_connections set status = '${before}' where connector_id = 'xero'; update hr.pay_schedules set is_active = false where id = '${sid}'; delete from hr.xero_employee_links where profile_id = '${id}'; update hr.staff_profiles set status = 'inactive' where id = '${id}'; update hr.xero_link set tenant_id = '', tenant_name = '', synced_at = null, is_demo = false where id; delete from hr.xero_employees where true;`);
  });
}

for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`Onboarding tax questions (${label}): three answers needed to submit, no tax file number, a foreign resident is not asked about the threshold`, async ({ page }) => {
    test.setTimeout(180_000);
    const p = await applyAsStaff(`tax-${label}`); await staffAdmin(adminClient, { action: "send_invite", profileId: p.id, purpose: "documents" }); const token = linkToken((await waitForHrMail(p.email, /your documents/i)).text);
    const saved = await onboard({ action: "save", t: token, patch: { first_name: "Tax", last_name: "Lab", date_of_birth: "1990-05-06", address_street: "1 E2E St", address_suburb: "Melbourne", address_state: "VIC", address_postcode: "3000", address_country: "Australia", emergency_name: "Em", emergency_relationship: "Sibling", emergency_phone: "+61 422 333 444", is_australian_citizen: true, nationality: "Australian", passport_number: "PE1234567", phone: `+614${String(RUN).slice(-6)}${label === "phone" ? 61 : 60}` } }); expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await onboard({ action: "upload", t: token, category: "Passport", expiryDate: inDays(1500) }, { bytes: pdfFor("Passport"), name: "Passport.pdf" })).status).toBe(200);
    const early = await onboard({ action: "submit", t: token }); expect(early.status).not.toBe(200); expect(JSON.stringify(early.body)).toContain("Tell us your residency status for tax purposes.");
    await page.setViewportSize(size); await page.goto(`/staff/onboard#t=${token}`); await page.getByTestId("staff-stepper").getByRole("button", { name: /Tax/ }).click(); const step = page.getByTestId("staff-step-tax"); await expect(step).toBeVisible(); await expect(page.getByTestId("staff-tax-note")).toContainText("We do not ask for your tax file number"); await expect(step).not.toContainText(/superannuation/i); await expect(page.getByTestId("staff-tax_residency-whm")).toHaveCount(0); await expect(step.locator("input")).toHaveCount(0);
    await page.getByTestId("staff-next").click(); await expect(page.getByText("Tell us your residency status for tax purposes.")).toBeVisible(); await expect(page.getByText("Tell us whether you have a study or training support loan.")).toBeVisible();
    await page.getByTestId("staff-tax_residency-resident").click(); await page.getByTestId("staff-tax_free_threshold-yes").click(); await page.getByTestId("staff-study_loan-no").click(); if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/wizard-tax-${label}.png`, fullPage: true });
    await page.getByTestId("staff-tax_residency-foreign").click(); await expect(page.getByTestId("staff-tax-foreign")).toBeVisible(); await expect(page.getByTestId("staff-tax_free_threshold-yes")).toHaveCount(0); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width); await page.getByTestId("staff-next").click();
    await expect(page.getByTestId("staff-review-tax")).toContainText("Foreign resident"); await expect(page.getByTestId("staff-problems")).toContainText("All required fields are complete."); expect(sql(`select tax_residency || '/' || tax_free_threshold || '/' || study_loan from hr.staff_profiles where id = '${p.id}'`)).toBe("foreign//no"); await page.getByTestId("staff-submit").click(); await expect.poll(() => sql(`select status from hr.staff_profiles where id = '${p.id}'`)).toBe("documents_submitted");
  });
}
