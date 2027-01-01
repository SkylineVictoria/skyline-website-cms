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
  assert.equal(r.overdueLabel("overdue", "Overdue", 30000), "Overdue (partially paid)", "OVERDUE-PART-PAID: overdue with a part payment");
  assert.equal(r.overdueLabel("overdue", "Overdue", 0), "Overdue", "overdue, nothing paid");
  assert.equal(r.overdueLabel("partially_paid", "Partially paid", 30000), "Partially paid", "not overdue yet: unchanged");
  assert.equal(r.overdueLabel("paid", "Paid", 100000), "Paid");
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
// FEES-SAFETY (owner 2026-12-10) with FEES-SAVE-AS-TYPED (owner 2026-12-13: "remove save fees"): a typed fee saves on its own once
// typing stops and the amount is valid (no Save fees button), a course without tuition shows the warning, and deleting a course with fee
// lines / intakes / applications needs its code typed, a reason (logged) and offers "Make inactive instead". Source checks; the database
// side is supabase/tests/continuous_enrolment.sql.
test("FEES-SAFETY: save as typed (valid amounts only), no-tuition warning, guarded course delete", async () => {
  const { readFileSync } = await import("node:fs");
  const fees = readFileSync("src/pages/admin/CourseFeesPage.tsx", "utf8");
  assert.match(fees, /if \(!dirty \|\| !valid \|\| busy \|\| !canEdit\) return;/, "only a valid typed amount saves on its own");
  assert.ok(!/"Save fees"/.test(fees), "no Save fees button");
  assert.match(fees, /NO_TUITION_WARNING = "No tuition fee set: offer letters and payment plans will show \$0"/);
  assert.match(fees, /Use suggested fees/);
  assert.equal((fees.match(/rto\("fees_save"/g) ?? []).length, 1, "one save call, in save()");
  const courses = readFileSync("src/pages/admin/lms/LmsCoursesPage.tsx", "utf8");
  assert.match(courses, /confirmWord=\{deleteGuard\?\.needsCode \? deleteGuard\.code : undefined\}/);
  assert.match(courses, /reasonLabel=\{deleteGuard\?\.needsCode \?/);
  assert.match(courses, /Make inactive instead/);
  assert.match(courses, /p_reason: reason \|\| null/);
});

// SCHOLARSHIPS (client 2026-12-10): the default letter template uses only variables the database fills (payment_scholarship_letter_data),
// the shared builder makes the PDF (the preview and document-signing use the same code), and the email never goes without the letter.
test("SCHOLARSHIPS: default template variables, letter PDF, email attachment", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("supabase/migrations/20261210220000_payment_scholarships.sql", "utf8");
  const seed = sql.slice(sql.indexOf("insert into hr.sign_templates("), sql.indexOf("where not exists (select 1 from hr.sign_templates where category = 'scholarship_letter')"));
  const used = [...new Set([...seed.matchAll(/\{\{\s*([a-z_.]+)\s*\}\}/g)].map((m) => m[1]))];
  const scholarshipKeys = [...sql.matchAll(/^\s*\('(scholarship\.[a-z_]+)', 'Scholarship'/gm)].map((m) => m[1]);
  assert.equal(scholarshipKeys.length, 12, "twelve Scholarship variables registered");
  const filled = new Set([...scholarshipKeys, "student.full_name", "student.given_name", "student.family_name", "student.email", "course.code", "course.name",
    "course.code_and_name", "course.start_date", "course.end_date", "institute.name", "page.number", "page.total"]);
  assert.deepEqual(used.filter((k) => !filled.has(k)), [], "every variable of the default letter has a value from the database");
  assert.match(sql, /r.source_kind = .institute. and r.key like .institute.%./, "the institute variables come from Website settings");
  for (const k of filled) if (!k.startsWith("page.") && !k.startsWith("institute.")) assert.match(sql, new RegExp(`'${k.replace(".", "\\.")}', (jsonb_build_object|case when)`), `${k} is set by payment_scholarship_letter_data`);

  const letter = await load.import<typeof import("../supabase/functions/_shared/student-letter.ts")>("../supabase/functions/_shared/student-letter.ts");
  const variable = (key: string, format: "text" | "money" | "multiline" = "text") => ({ key, group: "Scholarship" as const, label: key, description: "", sourceKind: "record" as const,
    source: "", format, inputType: "text" as const, required: true, editableSource: false, aliases: [], sample: "Sample" });
  const value = (v: string) => ({ value: v, raw: v, source: "test", missing: false });
  const source = { template: { title: "Scholarship letter", headerHtml: "<p>SLIT</p>", headerLaterHtml: null, footerHtml: "<p>Page {{page.number}} of {{page.total}}</p>",
      bodyHtml: "<p>Dear {{student.full_name}},</p><p>{{scholarship.name}}: -{{scholarship.amount}}</p><p>{{scholarship.schedule}}</p>" },
    registry: [variable("student.full_name"), variable("scholarship.name"), variable("scholarship.amount", "money"), variable("scholarship.schedule", "multiline"),
      { ...variable("page.number"), group: "Page" as const }, { ...variable("page.total"), group: "Page" as const }],
    values: { "student.full_name": value("ZZ Student"), "scholarship.name": value("ZZ Merit"), "scholarship.amount": value("$2,000.00"),
      "scholarship.schedule": value("Mon 14 Dec 2026: $2,000.00 (paid)\nThu 14 Jan 2027: $0.00 (waived by the scholarship)") } };
  const made = await letter.buildStudentLetterPdf(source, {});
  assert.deepEqual(made.missing, []);
  assert.equal(new TextDecoder().decode(made.bytes.slice(0, 5)), "%PDF-");
  const gap = await letter.buildStudentLetterPdf({ ...source, values: { ...source.values, "scholarship.name": { ...value(""), missing: true } } }, {});
  assert.deepEqual(gap.missing, ["scholarship.name"], "a variable without a value stops the official copy");

  const d = await load.import<typeof import("../supabase/functions/_shared/notification/delivery.ts")>("../supabase/functions/_shared/notification/delivery.ts");
  const claimed = { id: "d1", leaseToken: "l1", recipientEmail: "zz@blackhole.postmarkapp.com", subject: "Your scholarship", body: "Hello", event: "payment_scholarship_letter" } as unknown as import("../supabase/functions/_shared/notification/delivery.ts").ClaimedDelivery;
  const port = (result: unknown) => ({ scholarshipLetter: async () => result }) as unknown as import("../supabase/functions/_shared/notification/delivery.ts").DeliveryPort;
  const out = await d.composeBody(port({ fileName: "Scholarship letter - SK1 - ZZ Merit.pdf", sizeBytes: 9, contentBase64: "JVBERi0xLjQ=" }), claimed);
  assert.deepEqual(out.attachments?.map((a) => [a.name, a.contentType]), [["Scholarship letter - SK1 - ZZ Merit.pdf", "application/pdf"]]);
  await assert.rejects(() => d.composeBody(port(null), claimed), d.AttachmentUnavailableError, "no letter: the email waits");
});

test("INVOICE-SCHOLARSHIP-SUMMARY: one summary block above the lines only when the plan has a scholarship; the PDF prints it", async () => {
  const inv = await load.import<typeof import("../src/lib/invoicePdf.ts")>("../src/lib/invoicePdf.ts");
  const doc = {
    invoice: { id: "i1", number: "SLIT-INV-000099", date: "2026-12-18", dueDate: "2027-01-18", totalCents: 50000, paidCents: 0, balanceCents: 50000, isVoid: false,
      description: null, courseCode: "ZZ1", courseTitle: "ZZ Course", gstCents: 0, status: "unpaid", items: [{ description: "Instalment 7", totalCents: 50000, gstCents: 0, waived: false }], allocations: [] },
    student: { name: "ZZ Student", number: "SK0", email: null, address: null }, qualification: null, instalment: { kind: "instalment", planName: "ZZ plan", status: "unpaid" },
    bank: { accountName: "", bsb: "", accountNumber: "" }, payLink: null, headerHtml: "", letterValues: {},
  } as unknown as import("../src/lib/studentPayments.ts").InvoiceDocument;
  const withScholarship = { ...doc, planSummary: { tuitionCents: 950000, scholarshipCents: 150000, totalPayableCents: 800000 } };
  const html = inv.invoiceHtml(withScholarship);
  assert.match(html, /Tuition \$9,500 · Scholarship −\$1,500 · <strong>Total payable \$8,000<\/strong>/);
  assert.ok(html.indexOf("Tuition $9,500") < html.indexOf("Instalment 7"), "the block sits above the instalment lines");
  assert.equal(inv.scholarshipSummaryHtml({ planSummary: { tuitionCents: 950050, scholarshipCents: 150000, totalPayableCents: 800050 } }).includes("$9,500.50"), true, "cents only when there are some");
  assert.equal(inv.invoiceHtml(doc).includes("Tuition $"), false, "no block without a scholarship");
  assert.equal(inv.invoiceHtml({ ...doc, planSummary: null }), inv.invoiceHtml(doc), "an invoice without a scholarship prints exactly as before");
  const { buildDocumentPdf } = await load.import<typeof import("../supabase/functions/_shared/document-pdf.ts")>("../supabase/functions/_shared/document-pdf.ts");
  const made = await buildDocumentPdf({ title: "Invoice", header: null, headerLater: null, body: html, footer: null, values: {}, brackets: false, images: {} } as never) as { bytes: Uint8Array; unsupported?: string };
  assert.ok(!made.unsupported, `the PDF font prints the block (${made.unsupported ?? ""})`);
  assert.equal(new TextDecoder().decode(made.bytes.slice(0, 5)), "%PDF-");
});

// APPROVALS-ROWS (owner 2026-12-21): the approval rows read the student, the course and the change from the summary text.
test("approval rows: student, course and the change in one line", async () => {
  const g = await load.import<typeof import("../src/pages/admin/finance/payments/approvalGist.ts")>("../src/pages/admin/finance/payments/approvalGist.ts");
  const offer = g.approvalGist("Offer tuition for HIMANI PATEL (SLIT-2026-0305, AUR30620): standard $9,500.00, requested $8,500.00 (difference -$1,000.00), manual");
  assert.deepEqual([offer.who, offer.course, offer.change], ["HIMANI PATEL", "AUR30620", "$9,500 → $8,500 (−$1,000)"]);
  const sch = g.approvalGist("Scholarship for ZZ Scholarship Test (AUR30620): Merit (Merit) -$1,500.00. Tuition payable $9,500.00 -> $8,000.00. Reason");
  assert.deepEqual([sch.who, sch.course, sch.change], ["ZZ Scholarship Test", "AUR30620", "$9,500 → $8,000 (−$1,500)"]);
  const more = g.approvalGist("More instalments: Payment plan for Malhar R (AUR30620): 12 instalments, $12,000.00. 12 instalments, more than the library plan's 10. Reason");
  assert.equal(more.change, "10 → 12 instalments");
  const variation = g.approvalGist("Scholarship: Payment plan variation for ZZ Scholarship Test (AUR30620): ZZ TEST: scholarship of AUD $1,500 (check) The total goes down from $9,500.00 to $8,000.00.");
  assert.deepEqual([variation.who, variation.course, variation.change], ["ZZ Scholarship Test", "AUR30620", "$9,500 → $8,000 (−$1,500)"]);
  const lib = g.approvalGist('Library plan "monthly" v1: AUR40226 (CoE and VoE), 5 x $2,000.00 monthly');
  assert.deepEqual([lib.who, lib.course, lib.change], ["monthly", "AUR40226", "5 × $2,000 monthly"]);
  const move = g.approvalGist("Move ZZ STUDENT (SLIT-2026-0286) from ZZ TEST Agency (ACM) to PURVA. Reason: asked");
  assert.deepEqual([move.who, move.change], ["ZZ STUDENT", "ZZ TEST Agency (ACM) → PURVA"]);
  // MULTI-TENANT: the approver sees whose money it is and how much, also without a course
  const said = (t: string) => { const x = g.approvalGist(t); return `${x.who}|${x.course}|${x.change}`; };
  assert.equal(said("Credit note (correction) $200.00 on invoice ZZC-1 for Zz Credit: charged too much"), "Zz Credit|null|$200 · charged too much");
  assert.equal(said("Credit note (conditional waiver) $50.50 on invoice ZZC-1 for Zz Credit: waived for hardship (proof seen)"), "Zz Credit|null|$50.50 · waived for hardship (proof seen)");
  assert.equal(said("Write off $300.00 for Zz Debt: cannot be found"), "Zz Debt|null|$300 · cannot be found");
  assert.equal(said("Waiver of Replacement card $20.00 for Zz Fee: lost in the post"), "Zz Fee|null|$20 · lost in the post");
  assert.equal(said("Refund OBT-RF-000001: $600.00 to Zz Finance. Rule followed"), "Zz Finance|null|$600 · Rule followed");
  assert.equal(said("Refund exception: Zz Started · ZJ1. Student has started (induction completed). family reasons").split("|")[0], "Zz Started");
  assert.equal(said("Refer Zz Debt's debt to an external agency: third reminder"), "Zz Debt|null|third reminder");
  assert.equal(g.approvalGist(null).change, "—");
  assert.equal(g.melbourneDay("2026-12-21T14:30:00Z"), "2026-12-22");
});

// SCHOLARSHIP-SCHEDULE-FIX (owner 2026-12-21): a scholarship made by a CEO-approved plan change shows its schedule from the plan's versions
// (ZZ Scholarship Test: $9,500 -> $8,000, the last four $1,000 instalments but one become $500), never $0.00.
test("scholarship schedule as applied: read from the plan versions when none is stored", async () => {
  const sc = await load.import<typeof import("../src/lib/scholarshipSchedule.ts")>("../src/lib/scholarshipSchedule.ts");
  const due = (n: number) => `2027-${String(n).padStart(2, "0")}-01`;
  const snap = (amounts: number[]) => ({ totalCents: amounts.reduce((a, b) => a + b, 0), instalments: amounts.map((amountCents, n) => ({ id: `i${n}`, kind: "tuition", label: null, amountCents, dueDate: due(n + 1), issueDate: null })) });
  const v1 = [100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 100000, 50000];
  const v2 = [100000, 100000, 100000, 100000, 100000, 100000, 50000, 50000, 50000, 50000];
  const plan = {
    variations: [{ id: "var", status: "applied", baseVersion: 1, appliedVersion: 2, totalBeforeCents: 950000, totalAfterCents: 800000 }],
    versions: [{ version: 1, snapshot: snap(v1) }, { version: 2, snapshot: snap(v2) }],
    instalments: v2.map((_, n) => ({ id: `i${n}`, invoiceNumber: n < 2 ? `INV-${n}` : null })),
  } as unknown as import("../src/lib/studentPayments.ts").StaffPlan;
  const s = { amountCents: 150000, totalBeforeCents: 950000, totalAfterCents: 800000, basis: "amount", percent: null, result: { rows: [] } } as unknown as import("../src/lib/scholarships.ts").Scholarship;
  assert.equal(sc.usableSchedule(s.result), null, "the stored schedule has no rows");
  const p = sc.scheduleFromPlan(s, plan)!;
  assert.ok(p, "the schedule is rebuilt");
  assert.deepEqual([p.totalBeforeCents, p.totalAfterCents, p.amountCents], [950000, 800000, 150000]);
  assert.equal(p.rows.length, 10);
  assert.deepEqual(p.rows.filter((r) => r.reductionCents > 0).map((r) => [r.amountCents, r.newAmountCents, r.reductionCents]), [[100000, 50000, 50000], [100000, 50000, 50000], [100000, 50000, 50000]]);
  assert.equal(p.rows.reduce((n, r) => n + r.reductionCents, 0), 150000, "the reductions add up to the scholarship");
  assert.equal(p.rows[0].invoiceNumber, "INV-0");
  assert.equal(sc.scheduleFromPlan(s, { ...plan, variations: [], versions: [] } as typeof plan), null, "no versions: nothing is made up");
});

// PLAN-LAST-INSTALMENT (owner 2026-12-22): the database's wording of the limit, and what is read from an extended CoE / VoE (the admin checks it).
const ce = await load.import<typeof import("../src/lib/courseEndText.ts")>("../src/lib/courseEndText.ts");
test("course end: the limit message in the database's words", () => {
  assert.equal(ce.longDay("2027-06-20"), "20 Jun 2027");
  assert.equal(ce.longDay("2027-06-05"), "5 Jun 2027");
  assert.equal(ce.longDay(null), "—");
  assert.equal(ce.lastDueMessage("2027-06-20", { latestAllowed: "2027-06-13", courseEnd: "2027-06-20" }),
    "The last instalment is 20 Jun 2027. It must be on or before 13 Jun 2027 (course ends 20 Jun 2027). Change the dates or add an extended CoE / VoE.");
});
test("course end: dates read from a document", () => {
  assert.equal(ce.isoFrom("Proposed end date: 20/06/2027"), "2027-06-20");
  assert.equal(ce.isoFrom("ends 2027-06-20"), "2027-06-20");
  assert.equal(ce.isoFrom("20 June 2027"), "2027-06-20");
  assert.equal(ce.isoFrom("3rd Feb. 2028"), "2028-02-03");
  assert.equal(ce.isoFrom("31/02/2027"), null, "not a real date");
  assert.equal(ce.isoFrom("no date here"), null);
});
test("course end: an extended CoE / VoE's kind, number and end date", () => {
  const coe = ce.parseCoeText(["Confirmation of Enrolment", "CoE Code: E1234567", "Proposed Start Date 01/02/2026", "Proposed End Date 20/06/2027"]);
  assert.deepEqual([coe.kind, coe.number, coe.endDate], ["coe", "E1234567", "2027-06-20"]);
  const voe = ce.parseCoeText(["Variation of Enrolment", "VoE number V-778899", "Course end date", "13 June 2027"]);
  assert.deepEqual([voe.kind, voe.number, voe.endDate], ["voe", "V-778899", "2027-06-13"]);
  const none = ce.parseCoeText(["A letter", "Dated 01/01/2027"]);
  assert.deepEqual([none.kind, none.number, none.endDate], [null, null, null], "an unlabelled date is not taken as the end");
  assert.match(none.how, /type the details/);
});
