/**
 * DIGITAL-ID (owner 2026-12-23): offline test of the public ID check (supabase/functions/digital-id-check/core.ts) against a fake database.
 * Checks: only allowed fields leave the function (valid: name, type, photo, time; not valid: time only), the same "invalid" answer for a
 * malformed, unknown, expired or stopped code, a database answer with extra fields never passes them on, the rate limit, a staff photo
 * as a 60-second signed link and a student photo as the induction image only when it is a JPEG / PNG image.
 * STUDENT-LETTERS (owner 2026-12-23): the letter stamp (supabase/functions/_shared/letter-stamp.ts) adds the number and the check QR to page 1 only.
 * Run: npm run test:digital-id
 */
import assert from "node:assert/strict";
import { checkCode, CODE, type CheckDeps } from "../supabase/functions/digital-id-check/core";
import { PDFDocument } from "pdf-lib";
import { letterCheckAddress, stampLetter } from "../supabase/functions/_shared/letter-stamp";

const now = () => new Date("2026-12-23T02:05:00Z");
const screen = "AbCdEfGhIjKlMnOpQrStUvWx.59963412." + "0123456789abcdef0123456789abcdef";
const printed = "p." + "A".repeat(32);
let calls = 0;
const deps = (answer: Awaited<ReturnType<CheckDeps["check"]>>, over: Partial<CheckDeps> = {}): CheckDeps => ({
  rateOk: async () => true, check: async () => { calls++; return answer; }, signPhoto: async (b, p) => `https://lab/sign/${b}/${p}?t=60`, now, ...over,
});
let passed = 0;
const t = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok - ${name}`); };

await t("codes: screen and printed codes match, anything else does not", async () => {
  assert.ok(CODE.test(screen) && CODE.test(printed));
  for (const bad of ["", "abc", screen + "x", "p." + "A".repeat(31), screen.toUpperCase(), "../etc", screen.replace(".59963412.", ".x.")]) assert.ok(!CODE.test(bad), bad);
});
await t("a malformed code is invalid without asking the database", async () => {
  calls = 0;
  assert.deepEqual(await checkCode("not-a-code", deps({ valid: true, name: "X", label: "Staff" })), { status: "invalid", checkedAt: now().toISOString() });
  assert.equal(calls, 0);
});
await t("unknown, expired and stopped codes give the same invalid answer", async () => {
  const a = await checkCode(screen, deps({ valid: false }));
  const b = await checkCode(printed, deps({ valid: false, name: "Hidden", label: "Staff" } as never));
  assert.deepEqual(a, { status: "invalid", checkedAt: now().toISOString() });
  assert.deepEqual(b, a);
});
await t("valid staff: only name, type, a 60-second photo link and the time", async () => {
  const r = await checkCode(screen, deps({ valid: true, name: "Zz Staff", label: "Staff", photo: { type: "storage", bucket: "id-photos", path: "staff/x/p.jpg" },
    dob: "2000-01-01", usi: "ABC", email: "a@b", phone: "1", number: "ST0001" } as never));
  assert.deepEqual(Object.keys(r).sort(), ["checkedAt", "label", "name", "photo", "status"]);
  assert.deepEqual(r, { status: "valid", name: "Zz Staff", label: "Staff", photo: "https://lab/sign/id-photos/staff/x/p.jpg?t=60", checkedAt: now().toISOString() });
});
await t("valid student: the induction image only when it is a JPEG or PNG image", async () => {
  const ok = await checkCode(printed, deps({ valid: true, name: "Zz Student", label: "Current student", photo: { type: "data", data: "data:image/jpeg;base64,/9j/4A==" } }));
  assert.equal(ok.status === "valid" && ok.photo, "data:image/jpeg;base64,/9j/4A==");
  const svg = await checkCode(printed, deps({ valid: true, name: "Zz Student", label: "Current student", photo: { type: "data", data: "data:image/svg+xml;base64,PHN2Zz4=" } }));
  assert.equal(svg.status === "valid" && svg.photo, null);
  const other = await checkCode(printed, deps({ valid: true, name: "Zz", label: "Staff", photo: { type: "storage", bucket: "certificates", path: "x" } }));
  assert.equal(other.status === "valid" && other.photo, null);
});
await t("an unexpected type label is treated as invalid", async () => {
  assert.equal((await checkCode(screen, deps({ valid: true, name: "Zz", label: "Admin" }))).status, "invalid");
});
await t("rate limited: busy, and the database is not asked", async () => {
  calls = 0;
  assert.equal((await checkCode(screen, deps({ valid: true, name: "Zz", label: "Staff" }, { rateOk: async () => false }))).status, "busy");
  assert.equal(calls, 0);
});
await t("STUDENT-LETTERS: the stamp adds the number and the QR to page 1 and keeps the pages", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]); doc.addPage([595, 842]);
  const before = await doc.save();
  const url = letterCheckAddress("https://example.test/", "AbCdEfGhIjKlMnOpQrStUvWx");
  assert.equal(url, "https://example.test/check-letter/AbCdEfGhIjKlMnOpQrStUvWx");
  const after = await stampLetter(before, "SL-2026-00001", url);
  const read = await PDFDocument.load(after);
  assert.equal(read.getPageCount(), 2);
  const first = read.getPage(0).node.Contents(), second = read.getPage(1).node.Contents();
  assert.ok(first, "page 1 has the stamp");
  assert.ok(!second, "page 2 is left as it was");
  assert.ok(after.length > before.length + 500);
});
console.log(`# ${passed} passed`);
