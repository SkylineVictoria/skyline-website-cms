import { refuseHosted } from "./lab/hosted-guard.mjs";
refuseHosted("test-student-payments"); // local stack only; --allow-hosted to override (scripts/lab/hosted-guard.mjs)
// STUDENT-PAYMENTS (owner 2026-12-09): the plan editor's checks (src/lib/studentPaymentsRules.ts); the database repeats them on save
// (supabase/tests/student_payments.sql).
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, { alias: { "@": path.resolve("src") } });
const r = await load.import<typeof import("../src/lib/studentPaymentsRules.ts")>("../src/lib/studentPaymentsRules.ts");
type Row = import("../src/lib/studentPaymentsRules.ts").EditRow;

const row = (amountCents: number, dueDate: string, extra: Partial<Row> = {}): Row => ({ amountCents, dueDate, locked: false, paidCents: 0, ...extra });
const twelve = Array.from({ length: 12 }, (_, k) => row(100000, r.monthAdd("2026-12-09", k, 9)));

test("monthAdd: same day each month; the 29th-31st fall back to the month's last day", () => {
  assert.equal(r.monthAdd("2026-12-09", 1, 9), "2027-01-09");
  assert.equal(r.monthAdd("2027-01-31", 1, 31), "2027-02-28");
  assert.equal(r.monthAdd("2028-01-31", 1, 31), "2028-02-29");
  assert.equal(r.monthAdd("2027-01-31", 2, 31), "2027-03-31");
  assert.equal(r.monthAdd("2026-08-30", 6, 30), "2027-02-28");
});
test("parseMoney / money", () => {
  assert.equal(r.parseMoney("1,000"), 100000);
  assert.equal(r.parseMoney("$500.5"), 50050);
  assert.equal(r.parseMoney("0"), 0);
  assert.equal(r.parseMoney("-5"), null);
  assert.equal(r.parseMoney("12.345"), null);
  assert.equal(r.parseMoney("abc"), null);
  assert.equal(r.money(650000), "$6,500.00");
  assert.equal(r.money(-50000), "-$500.00");
});
test("the 12,000 example: 6 x 1,000 + 500 + 5 x 0 balances against a 6,500 total; concession 5,500", () => {
  const rows = twelve.map((x, k) => ({ ...x, amountCents: k < 6 ? 100000 : k === 6 ? 50000 : 0 }));
  assert.equal(r.rowsTotal(rows), 650000);
  assert.equal(r.planDifference(650000, rows), 0);
  assert.equal(r.concessionFor(1200000, 650000), 550000);
  assert.equal(r.outOfOrder(rows), -1);
});
test("difference: positive = still to place, negative = too much", () => {
  assert.equal(r.planDifference(1250000, twelve), 50000);
  assert.equal(r.planDifference(1150000, twelve), -50000);
});
test("dates out of order are found", () => {
  const rows = twelve.map((x) => ({ ...x }));
  rows[4] = { ...rows[4], dueDate: "2026-12-01" };
  assert.equal(r.outOfOrder(rows), 4);
});
test("spread: shares the difference over unpaid instalments; paid / part-paid ones keep their amount", () => {
  const rows = twelve.map((x, k) => (k < 2 ? { ...x, locked: true, paidCents: 100000 } : k === 2 ? { ...x, paidCents: 20000 } : x));
  const up = r.spreadDifference(rows, 1210000)!;
  assert.equal(r.rowsTotal(up), 1210000);
  assert.deepEqual(up.slice(0, 3).map((x) => x.amountCents), [100000, 100000, 100000]);
  assert.ok(up.slice(3).every((x) => x.amountCents >= 101111 && x.amountCents <= 101112));
  const down = r.spreadDifference(rows, 400000)!;
  assert.equal(r.rowsTotal(down), 400000);
  assert.ok(down.every((x) => x.amountCents >= 0));
  assert.deepEqual(down.slice(0, 3).map((x) => x.amountCents), [100000, 100000, 100000]);
  assert.equal(r.spreadDifference(rows, 200000), null, "cannot go below what is locked");
  assert.equal(r.spreadDifference(rows.map((x) => ({ ...x, locked: true })), 1300000), null);
});
test("spread: an odd difference puts the cents on the last editable instalment", () => {
  const rows = [row(100, "2026-12-09"), row(100, "2027-01-09"), row(100, "2027-02-09")];
  const out = r.spreadDifference(rows, 401)!;
  assert.deepEqual(out.map((x) => x.amountCents), [133, 133, 135]);
  const shrink = r.spreadDifference([row(0, "2026-12-09"), row(500, "2027-01-09")], 100)!;
  assert.deepEqual(shrink.map((x) => x.amountCents), [0, 100]);
});
test("CoE 50% up front: deposit + instalments due before the course start against half of the tuition", () => {
  const rows = [row(300000, "2026-12-01"), row(300000, "2027-01-09"), row(300000, "2027-02-09")];
  const base = { depositCents: 300000, totalCents: 900000, rows, courseStartDate: "2027-01-01", coe: true };
  assert.deepEqual(r.prepaidCheck(base), { prepaidCents: 600000, tuitionCents: 1200000, over: false });
  assert.equal(r.prepaidCheck({ ...base, rows: [row(300000, "2026-12-01"), row(300000, "2026-12-20"), row(300000, "2027-02-09")] }).over, true);
  assert.equal(r.prepaidCheck({ ...base, rows: [row(900000, "2026-12-01")], coe: false }).over, false, "VoE / domestic: no check");
});
test("statuses and Pay now", () => {
  assert.deepEqual(Object.keys(r.INSTALMENT_STATUS).map(r.statusLabel), ["Upcoming", "Due", "Overdue", "Partially paid", "Paid", "Waived", "On hold", "Cancelled"]);
  assert.equal(r.canPayNow("due", 100000), true);
  assert.equal(r.canPayNow("overdue", 100000), true);
  assert.equal(r.canPayNow("partially_paid", 30000), true);
  assert.equal(r.canPayNow("upcoming", 100000), false);
  assert.equal(r.canPayNow("waived", 0), false);
  assert.equal(r.canPayNow("on_hold", 100000), false);
  assert.equal(r.canPayNow("due", 40), false, "under the Stripe minimum");
});
test("next due date: a month after the last, on the plan's day", () => {
  assert.equal(r.nextDueDate(twelve, 9, "2026-12-09"), "2027-12-09");
  assert.equal(r.nextDueDate([row(1, "2027-01-31")], 31, "2026-12-09"), "2027-02-28");
  assert.equal(r.nextDueDate([], null, "2026-12-09"), "2026-12-09");
});
// FEES-SAFETY (owner 2026-12-10): course fees never save on their own (a person presses Save fees; the suggested fees only fill the
// boxes), a course without tuition shows the warning, and deleting a course with fee lines / intakes / applications needs its code typed,
// a reason (logged) and offers "Make inactive instead". Source checks; the database side is supabase/tests/continuous_enrolment.sql.
test("FEES-SAFETY: no autosave, suggestion only, no-tuition warning, guarded course delete", async () => {
  const { readFileSync } = await import("node:fs");
  const fees = readFileSync("src/pages/admin/CourseFeesPage.tsx", "utf8");
  assert.ok(!/setTimeout\(/.test(fees), "the fees editor has no timer that saves");
  assert.match(fees, /NO_TUITION_WARNING = "No tuition fee set: offer letters and payment plans will show \$0"/);
  assert.match(fees, /Use suggested fees/);
  assert.match(fees, />\{busy \? "Saving…" : "Save fees"\}</);
  assert.equal((fees.match(/rto\("fees_save"/g) ?? []).length, 1, "one save call, in save()");
  const courses = readFileSync("src/pages/admin/lms/LmsCoursesPage.tsx", "utf8");
  assert.match(courses, /confirmWord=\{deleteGuard\?\.needsCode \? deleteGuard\.code : undefined\}/);
  assert.match(courses, /reasonLabel=\{deleteGuard\?\.needsCode \?/);
  assert.match(courses, /Make inactive instead/);
  assert.match(courses, /p_reason: reason \|\| null/);
});
