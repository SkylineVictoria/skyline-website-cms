import { refuseHosted } from "./lab/hosted-guard.mjs";
refuseHosted("test-induction-session"); // local stack only; --allow-hosted to override (scripts/lab/hosted-guard.mjs)
// INDUCTION-SESSIONS (owner 2026-12-09): the student portal card states and the session helpers (src/lib/inductionSession.ts).
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { createJiti } from "jiti";

const load = createJiti(import.meta.url, { alias: { "@": path.resolve("src") } });
const s = await load.import<typeof import("../src/lib/inductionSession.ts")>("../src/lib/inductionSession.ts");

const now = new Date("2026-12-09T10:00:00+11:00");
const pass = { applicationId: "a1", sessionId: "11111111-1111-4111-8111-111111111111", pass: "p", endsAt: "2026-12-09T12:00:00+11:00" };

test("card: Awaiting induction without a session pass says inductions are completed on campus (no dialog)", () => {
  assert.equal(s.inductionCardState({ todo: true, done: false }, null, now), "campus");
  assert.equal(s.inductionCardState({ todo: false, done: false, setupPending: true }, null, now), "setup"); // INDUCTION-SETUP-COMPLETE
  assert.equal(s.CAMPUS_MESSAGE, "Inductions are completed on campus. Scan the QR code on the screen during your induction session.");
});
test("card: a valid pass of an open session lets the student sign", () => {
  assert.equal(s.inductionCardState({ todo: true, done: false }, pass, now), "sign");
});
test("card: a pass of a session that has ended is not enough", () => {
  assert.equal(s.inductionCardState({ todo: true, done: false }, { ...pass, endsAt: "2026-12-09T09:59:00+11:00" }, now), "campus");
});
test("card: signed, not confirmed waits for staff; marked not present asks for another session", () => {
  assert.equal(s.inductionCardState({ todo: false, waiting: true, done: false }, null, now), "waiting");
  assert.equal(s.WAITING_MESSAGE, "Thanks. Please wait while staff confirm your attendance.");
  assert.equal(s.inductionCardState({ todo: false, waiting: true, done: false, notPresent: "Not present at the induction session on 09/12/2026" }, pass, now), "not_present");
});
test("card: confirmed reads Your induction is complete; nothing to do shows nothing", () => {
  assert.equal(s.inductionCardState({ todo: false, waiting: false, done: true }, null, now), "done");
  assert.equal(s.DONE_MESSAGE, "Your induction is complete.");
  assert.equal(s.inductionCardState({ todo: false, done: false }, pass, now), "none");
});
test("QR address and the address after a scan", () => {
  const url = s.sessionQrUrl("https://example.test/", pass.sessionId, "abcdef0123456789abcdef01");
  assert.equal(url, `https://example.test/agency/applications?session=${pass.sessionId}&t=abcdef0123456789abcdef01`);
  assert.deepEqual(s.sessionFromParams(new URL(url).searchParams), { sessionId: pass.sessionId, token: "abcdef0123456789abcdef01" });
  assert.equal(s.sessionFromParams(new URLSearchParams("session=x&t=abc")), null);
  assert.equal(s.sessionFromParams(new URLSearchParams(`session=${pass.sessionId}`)), null);
});
test("short code as typed", () => {
  assert.equal(s.normaliseSessionCode(" ab-c 12 3x"), "ABC123");
});
test("pass kept per application; an ended session's pass is dropped", () => {
  const box = new Map<string, string>();
  const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) };
  s.savePass(store, pass);
  assert.equal(s.readPass(store, "a1", now)?.pass, "p");
  assert.equal(s.readPass(store, "other", now), null);
  assert.equal(s.readPass(store, "a1", new Date("2026-12-09T12:00:01+11:00")), null);
  assert.equal(box.size, 0);
});
test("drawer status line", () => {
  const fmt = (iso: string) => iso.split("-").reverse().join("/");
  assert.equal(s.inductionStatusLine({ state: "awaiting" }, fmt), "Awaiting induction");
  assert.equal(s.inductionStatusLine({ state: "signed" }, fmt), "Signed, awaiting staff confirmation");
  assert.equal(s.inductionStatusLine({ state: "setup_pending" }, fmt), "Signed – setup pending"); // INDUCTION-SETUP-COMPLETE
  assert.equal(s.inductionStatusLine({ state: "inducted", inductedOn: "2026-12-09", by: "Pat Staff", campus: "King Street campus" }, fmt), "Inducted 09/12/2026 by Pat Staff (King Street campus)");
});
// INDUCTION-MOVE: induction times are Melbourne wall-clock times on any computer (month 0-based here, as new Date takes it)
const mel = (y: number, mi: number, d: number, h = 0, m = 0) => s.melbourneInstant(y, mi + 1, d, h, m);
test("INDUCTION-MOVE: Melbourne time whatever the computer's zone; end after start; overlap; creator label", () => {
  assert.equal(s.isoDay(new Date("2026-12-20T13:27:23Z")), "2026-12-21");
  assert.equal(s.time12("2026-12-20T13:27:23Z"), "12:27 AM");
  assert.equal(s.hhmmOf("2026-12-20T13:27:23Z"), "00:27");
  assert.equal(s.dateTimeOf("2026-12-21", "00:27")?.toISOString(), "2026-12-20T13:27:00.000Z");
  assert.equal(s.dateTimeOf("2026-07-01", "09:00")?.toISOString(), "2026-06-30T23:00:00.000Z");
  assert.equal(s.autoSessionName(new Date("2026-12-20T13:27:23Z")), "21 Dec · Morning induction");
  assert.equal(s.autoSessionName(s.dateTimeOf("2026-01-01", "10:00")!), "1 Jan · Morning induction");
  assert.equal(s.endAfter("10:00", 120), "12:00");
  assert.equal(s.endAfter("23:00", 120), "23:55");
  assert.equal(s.overlaps("2026-01-01T00:00:00Z", "2026-01-01T02:00:00Z", "2026-01-01T01:00:00Z", "2026-01-01T03:00:00Z"), true);
  assert.equal(s.overlaps("2026-01-01T00:00:00Z", "2026-01-01T01:00:00Z", "2026-01-01T01:00:00Z", "2026-01-01T03:00:00Z"), false);
  assert.equal(s.creatorLabel("Hardik Amin (Admin, RTO Manager)"), "Hardik Amin · Admin, RTO Manager");
  assert.equal(s.creatorLabel("Staff"), "Staff");
});
test("session times: default end two hours on, an end time already past means tomorrow, days to start", () => {
  const at = mel(2026, 11, 9, 10, 15);
  assert.equal(s.defaultSessionEnd(at), "12:15");
  assert.equal(s.isoDay(s.endTimeToDate("12:15", at)!), "2026-12-09");
  assert.equal(s.isoDay(s.endTimeToDate("09:00", at)!), "2026-12-10");
  assert.equal(s.endTimeToDate("9am", at), null);
  assert.equal(s.daysToStartLabel(0), "Starts today");
  assert.equal(s.daysToStartLabel(3), "3 days to start");
  assert.equal(s.daysToStartLabel(-1), "Started 1 day ago");
  assert.equal(s.timeLeft("2026-12-09T11:20:00+11:00", now), "1 h 20 min left");
});
test("INDUCTION-NO-PLACE: times read in 12-hour form; the picker stores HH:MM as before", () => {
  assert.equal(s.time12(mel(2026, 11, 9, 14, 30)), "2:30 PM");
  assert.equal(s.time12(mel(2026, 11, 9, 0, 5)), "12:05 AM");
  assert.equal(s.time12(mel(2026, 11, 9, 12, 0)), "12:00 PM");
  assert.equal(s.time12("not a date"), "");
  assert.deepEqual(s.hhmmTo12("14:30"), { hour: 2, minute: 30, pm: true });
  assert.deepEqual(s.hhmmTo12("00:15"), { hour: 12, minute: 15, pm: false });
  assert.equal(s.hhmmFrom12(2, 30, true), "14:30");
  assert.equal(s.hhmmFrom12(12, 0, false), "00:00");
  assert.equal(s.hhmmFrom12(12, 45, true), "12:45");
  for (const v of ["00:00", "09:05", "12:00", "23:55"]) { const p = s.hhmmTo12(v); assert.equal(s.hhmmFrom12(p.hour, p.minute, p.pm), v); }
});

// INDUCTION-COMPLETES (owner 2026-12-16): the session name from its date and time of day; the date and time pickers; the not-started message
test("session name: '16 Dec · Morning induction' / Afternoon / Evening, the stored name first", () => {
  assert.equal(s.autoSessionName(mel(2026, 11, 16, 9, 30)), "16 Dec · Morning induction");
  assert.equal(s.autoSessionName(mel(2026, 11, 16, 11, 59)), "16 Dec · Morning induction");
  assert.equal(s.autoSessionName(mel(2026, 11, 16, 12, 0)), "16 Dec · Afternoon induction");
  assert.equal(s.autoSessionName(mel(2026, 11, 16, 16, 55)), "16 Dec · Afternoon induction");
  assert.equal(s.autoSessionName(mel(2026, 11, 16, 17, 0)), "16 Dec · Evening induction");
  assert.equal(s.sessionName({ name: "  Late intake  ", startsAt: mel(2026, 11, 16, 9).toISOString() }), "Late intake");
  assert.equal(s.sessionName({ name: null, startsAt: mel(2026, 0, 5, 18).toISOString() }), "5 Jan · Evening induction");
});
test("date and time pickers: local date + HH:MM; the default start is now, to the 5 minutes before", () => {
  assert.equal(s.dateTimeOf("2026-12-16", "14:05")?.getTime(), mel(2026, 11, 16, 14, 5).getTime());
  assert.equal(s.dateTimeOf("", "14:05"), null);
  assert.equal(s.dateTimeOf("2026-12-16", "2pm"), null);
  assert.equal(s.isoDay(mel(2026, 0, 5)), "2026-01-05");
  assert.equal(s.defaultSessionStart(mel(2026, 11, 16, 9, 1)), "09:00");
  assert.equal(s.defaultSessionStart(mel(2026, 11, 16, 9, 55)), "09:55");
  assert.equal(s.defaultSessionStart(mel(2026, 11, 16, 23, 58)), "23:55");
  // after 10 pm the proposed end is on the next day, before that on the same day
  assert.equal(s.defaultSessionEnd(mel(2026, 11, 31, 23, 25)), "01:25");
  assert.equal(s.defaultSessionEndDay(mel(2026, 11, 31, 23, 25)), "2027-01-01");
  assert.equal(s.defaultSessionEndDay(mel(2026, 11, 31, 21, 55)), "2026-12-31");
  assert.equal(s.defaultSessionStart(mel(2026, 11, 16, 0, 3)), "00:00");
  assert.equal(s.NOT_STARTED_MESSAGE, "Your induction opens when staff start your session at college.");
});

// INDUCTION-INTERACTIVE (owner 2026-12-22): contact details, checklist topics and the ID photo on the induction form
const x = await load.import<typeof import("../src/lib/inductionInteractive.ts")>("../src/lib/inductionInteractive.ts");
const contact = { street: "1 King Street", line2: "", suburb: "MELBOURNE", state: "VIC", postcode: "3000", mobile: "+61412345678", email: "a@example.com", emergencyName: "Ann Lee", emergencyPhone: "0412", emergencyRelationship: "" };
test("contact: only changed answers are sent and checked; an untouched old answer never blocks", () => {
  assert.deepEqual(x.contactChanges(contact, { ...contact, email: " A@Example.com ", state: "vic" }), {});
  assert.deepEqual(x.contactChanges(contact, { ...contact, email: "New@Example.com" }), { email: "new@example.com" });
  assert.deepEqual(x.contactProblems(contact, { ...contact, email: "new@example.com" }), {}); // the old emergency number is not good, but not touched
  assert.deepEqual(Object.keys(x.contactProblems(contact, { ...contact, email: "nope", postcode: "30", mobile: "", emergencyName: "" })).sort(), ["email", "emergencyName", "mobile", "postcode"]);
  assert.equal(x.contactAddress(contact), "1 King Street, MELBOURNE VIC 3000");
});
test("checklist: links open only real documents; the others are named to ask staff; every topic is confirmed on its own", () => {
  const topics = [{ key: "refund", label: "2) Refund policy", documents: ["p", "f", "gone"] }, { key: "visa", label: "21) Visa", link: "https://a.test/v.pdf", links: [{ label: "Same", url: "https://a.test/v.pdf" }] }];
  const docs = [{ id: "p", name: "Refund Policy", url: "https://slit.edu.au/under-maintenance/" }, { id: "f", name: "Refund Form", url: "https://slit.edu.au/f.pdf" }];
  assert.deepEqual(x.topicLinks(topics[0], docs), { links: [{ label: "Refund Form", url: "https://slit.edu.au/f.pdf" }], notOnline: ["Refund Policy"] });
  assert.deepEqual(x.topicLinks(topics[1], docs).links, [{ label: "Visa", url: "https://a.test/v.pdf" }]);
  assert.equal(x.canOpenDocument("javascript:alert(1)"), false);
  assert.equal(x.allAcknowledged(topics, new Set(["refund"])), false);
  assert.equal(x.nextTopic(topics, new Set(["visa"]), "visa"), "refund");
  assert.equal(x.nextTopic(topics, new Set(["visa", "refund"]), "refund"), null);
  assert.equal(x.allAcknowledged(topics, new Set(["visa", "refund"])), true);
});
test("ID photo: a centred 3:4 portrait, never enlarged; camera problems say what to do", () => {
  assert.deepEqual(x.photoCrop(1920, 1440), { x: 420, y: 0, w: 1080, h: 1440, outW: 900, outH: 1200 });
  assert.deepEqual(x.photoCrop(480, 640), { x: 0, y: 0, w: 480, h: 640, outW: 480, outH: 640 });
  assert.match(x.cameraProblem("NotAllowedError"), /Allow the camera/);
  assert.match(x.cameraProblem("NotFoundError"), /No camera/);
});
test("MULTI-TENANT: no screen takes today from London's clock (in Melbourne that is yesterday until 11 in the morning)", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith("MfaStepUp.tsx"));
  assert.deepEqual(files.filter((f) => /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/.test(readFileSync(path.join("src", f), "utf8"))), []);
  const { institutionToday } = await load.import<typeof import("../src/lib/timeZone.ts")>("../src/lib/timeZone.ts");
  assert.equal(institutionToday(new Date("2026-12-31T13:30:00Z")), "2027-01-01");
  assert.equal(institutionToday(new Date("2026-12-31T12:30:00Z")), "2026-12-31");
});
