// INDUCTION-ONLINE (owner 2026-12-08): the induction form's types and its signed PDF (4 pages: instruction, checklist, enrolment form,
// CCTV acknowledgement and media consent), built from the values public.induction_form returns. No Supabase client here (tests load it).
import { brandText } from "./brandText";
import type { LetterValue, LetterVariable } from "../../supabase/functions/_shared/letter-variables";

export interface InductionTopic { key: string; label: string; details?: string[]; link?: string | null;
  /** INDUCTION-INTERACTIVE (owner 2026-12-22): shown when the topic is opened (not printed): the information, the ids of published documents, other links. */
  info?: string; documents?: string[]; links?: { label: string; url: string }[] }
export interface InductionStep { title: string; text?: string; link?: string | null }
export interface InductionContent {
  instructionTitle: string; instructionIntro?: string; afterSteps: InductionStep[]; importantInfo: string[];
  checklistTitle: string; topics: InductionTopic[]; checklistConfirm: string; checklistDeclaration: string;
  enrolmentTitle: string; enrolmentDeclaration: string;
  mediaFormTitle: string; cctvTitle: string; cctvIntro: string; cctvPoints: string[]; cctvStatement: string;
  consentTitle: string; consentIntro: string; consentChoices: { key: "publications" | "events"; label: string }[]; consentNote: string; consentWithdrawal: string;
  footerLabel: string;
}
export interface InductionDetails {
  fullName: string; givenNames: string; familyName: string; studentId: string; email: string; mobile: string; course: string; dob: string; gender: string;
  passportNumber: string; visaNumber: string; visaExpiry: string; address: string; usi: string;
  emergencyName: string; emergencyAddress: string; emergencyPhone: string; emergencyRelationship: string;
}
/** INDUCTION-SESSIONS: who witnessed the induction in person, where and when (printed in the office-use area). */
/** INDUCTION-WITNESS-ROLES (owner 2026-12-09): who may witness an induction: name, role ("Admin, RTO Manager" / "Staff") and "<name> (<role>)". */
export interface InductionWitness { name: string; role: string; label: string }
/** "<name> (<role>)", or the name alone for inductions witnessed before roles were kept. */
export const witnessLabel = (name: string | null | undefined, role?: string | null) => name ? (role ? `${name} (${role})` : name) : "";

export interface InductionInPerson { campus?: string | null; room?: string | null; witness: string; date: string }
export interface InductionOffice { smsBy: string | null; smsOn: string | null; prismsBy: string | null; prismsOn: string | null; updatedBy?: string | null; updatedAt?: string | null; inPerson?: InductionInPerson | null }
/** "Completed in person at <campus>, <room>, witnessed by <staff>, <date>". */
export function inPersonLine(p: InductionInPerson): string {
  // INDUCTION-NO-PLACE (2026-12-15): no campus / room on new inductions (older ones keep theirs)
  const place = [p.campus, p.room].filter(Boolean).join(", ");
  return `Completed in person${place ? ` at ${place}` : ""}, witnessed by ${p.witness}, ${auDate(p.date)}`;
}
export interface InductionSession { id: string; campus: string | null; room: string | null;
  /** INDUCTION-COMPLETES: the name staff gave (or null: the screen shows the automatic name); planned = starts later. */
  name?: string | null; planned?: boolean; startsAt: string; endsAt: string; startedBy: string; endedAt: string | null; endedBy: string | null; open: boolean; closedAutomatically: boolean; day: string }
export interface InductionMedia { publications: boolean; events: boolean }
export interface InductionSubmission {
  id: string; signedAt: string; signedOn: string; signerName: string; templateVersion: number;
  /** INDUCTION-SESSIONS: signed in a session (on the student's phone) or on a staff device (witnessed). */
  method?: "online" | "session" | "device" | null; sessionId?: string | null; deviceStaff?: string | null;
  topics: { key: string; label: string; answer: string; initials: string }[];
  media: InductionMedia & { publicationsSigned: boolean; eventsSigned: boolean };
  mediaLog: { choice: string; consented: boolean; noticeOn: string; note: string | null; by: string | null; at: string }[];
  signature: string; office: InductionOffice; revision: number;
  documents: { id: string; kind: string; title: string; fileName: string | null; createdAt: string; sha256: string | null }[];
}
/** INDUCTION-OSHC (owner 2026-12-09): memberName, coverType and start are read from the certificate with provider, number and end date. */
export interface InductionOshc { provider: string | null; policyNumber: string | null; expiry: string | null; memberName?: string | null; coverType?: string | null; start?: string | null }
/** One line for the PDF and the staff panel: provider, number, member, cover, period. */
export function oshcSummary(o: InductionOshc): string {
  const period = o.start && o.expiry ? `${auDate(o.start)} to ${auDate(o.expiry)}` : o.expiry ? `expires ${auDate(o.expiry)}` : "";
  return [o.provider, o.policyNumber, o.memberName ? `member ${o.memberName}` : "", o.coverType ? `${o.coverType} cover` : "", period].filter(Boolean).join(", ");
}
export interface InductionForm {
  applicationId: string; reference: string | null; status: string; statusLabel: string; viewer: "student" | "staff";
  canSign: boolean; qualificationReady: boolean; domestic: boolean; today: string;
  /** INDUCTION-SESSIONS: staff may open the dialog on their screen for the student; signed but not confirmed yet; the signing session. */
  canDevice?: boolean; pending?: boolean; session?: InductionSession | null;
  /** INDUCTION-WITNESS-ROLES: the signed-in staff member as a witness (Admin / RTO Manager / Staff), null when they may not witness. */
  me?: InductionWitness | null;
  /** INDUCTION-OSHC: the latest course end of the Qualification (the OSHC should cover it). */
  courseEnd?: string | null;
  /** INDUCTION-PLACEMENT: inducted, but the Qualification has not started yet (staff task open); the reason only for staff. */
  placementPending?: boolean; placementProblem?: string | null;
  template: { version: number; content: InductionContent; headerHtml: string | null; footerHtml: string | null };
  letterValues: Record<string, LetterValue>;
  details: InductionDetails; initials: string; oshc: InductionOshc;
  inducted: { on: string; by: string | null; at: string; online: boolean; method?: string | null; witness?: string | null; witnessRole?: string | null; witnessedAt?: string | null; campus?: string | null; room?: string | null } | null;
  link: string | null; linkSent: { at: string | null; count: number } | null;
  changeRequests: { id: string; detail: string | null; status: "open" | "done"; at: string; closedNote: string | null; closedAt: string | null }[];
  submission: InductionSubmission | null;
}
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** dd/mm/yyyy from yyyy-mm-dd (or the text as given). */
export const auDate = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? "");
};
/* ------------------------------------------------------------------ the PDF */
const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\{\{/g, "{ {");
const p = (html: string, style = "") => `<p${style ? ` style="${style}"` : ""}>${html}</p>`;
const small = (text: string) => `<span style="font-size:8.5pt">${text}</span>`;
const cell = (html: string, style = "") => `<td style="border:0.75pt solid #000000;padding:3pt 4pt;vertical-align:middle;${style}">${html}</td>`;
const ORANGE = "#f28c38", RED = "#e00000", PALE = "#eef4fc";
const sig = (png: string | null, h = 28) => (png ? `<img src="${png}" style="height:${h}px">` : "");
/** PDF-CHECKBOXES (2026-12-16): a ticked / an empty box. The document engine draws these characters as the shared vector box
 *  (supabase/functions/_shared/pdf-checkbox.ts), never as font glyphs (the earlier "[X]" / "[  ]" text looked wrong). */
export const TICKED = "☑", EMPTY = "☐";

export interface InductionPdfInput {
  form: Pick<InductionForm, "template" | "letterValues" | "details" | "initials" | "domestic">;
  signedOn: string;
  signature: string;
  oshc: InductionOshc;
  media: InductionMedia;
  office?: InductionOffice | null;
}

/** The four pages, as HTML for the shared engine. */
export function inductionPages(input: InductionPdfInput): string[] {
  const c = input.form.template.content, d = input.form.details, date = esc(auDate(input.signedOn)), sigImg = sig(input.signature);
  const office = input.office ?? null;
  const page1 = [
    `<h2 style="text-align:center"><u>${esc(c.instructionTitle)}</u></h2>`,
    c.instructionIntro ? p(esc(c.instructionIntro)) : "",
    p(`<strong>Completed online by</strong> ${esc(d.fullName)} (${esc(d.studentId)}) <strong>on</strong> ${date}.`),
    c.afterSteps.length ? `<h4><u>AFTER YOUR INDUCTION</u></h4>` + c.afterSteps.map((s, i) => p(`<strong>Step ${i + 1}: ${esc(s.title)}</strong>${s.text ? `<br>${esc(s.text)}` : ""}${s.link ? `<br><a href="${esc(s.link)}">${esc(s.link)}</a>` : ""}`)).join("") : "",
    c.importantInfo.length ? `<table style="width:100%;border:0.75pt solid #000000"><tr><td style="border:0.75pt solid #000000;padding:6pt 8pt">`
      + p(`<strong><u>IMPORTANT INFORMATION</u></strong>`, "text-align:center") + c.importantInfo.map((x) => p(`• ${esc(x)}`)).join("") + `</td></tr></table>` : "",
  ].join("");
  const topicRows = c.topics.map((t) => {
    const label = `${t.link ? `<a href="${esc(t.link)}">${esc(t.label)}</a>` : `<strong>${esc(t.label)}</strong>`}${(t.details ?? []).map((x) => `<br>${small(`→ ${esc(x)}`)}`).join("")}`;
    return `<tr>${cell(label, "width:62%")}${cell(TICKED, "width:11%;text-align:center")}${cell(EMPTY, "width:11%;text-align:center")}${cell(esc(input.form.initials), "width:16%;text-align:center")}</tr>`;
  }).join("");
  const head = (text: string, style = "") => `<td style="border:0.75pt solid #000000;padding:3pt 4pt;background-color:${ORANGE};${style}"><strong>${text}</strong></td>`;
  const page2 = [
    `<h3 style="text-align:center">${esc(c.checklistTitle)}</h3>`,
    p(`<strong>Student full name:</strong> ${esc(d.fullName)}`), p(`<strong>Student ID:</strong> ${esc(d.studentId)}`),
    p(`<strong>Email:</strong> ${esc(d.email)}&nbsp;&nbsp;&nbsp;&nbsp;<strong>Mobile:</strong> ${esc(d.mobile)}`), p(`<strong>Course:</strong> ${esc(d.course)}`),
    `<table style="width:100%;border:0.75pt solid #000000"><tr>${head("Information topic")}${head("Yes", "text-align:center")}${head("No", "text-align:center")}${head("Student initial", "text-align:center")}</tr>${topicRows}</table>`,
    p(`${TICKED} ${esc(c.checklistConfirm)}`),
    `<h4>DECLARATION</h4>`, p(esc(c.checklistDeclaration)),
    p(`<strong>Signature:</strong> ${sigImg}&nbsp;&nbsp;&nbsp;&nbsp;<strong>Date:</strong> ${date}`),
  ].join("");
  const row = (label: string, value: string) => `<tr>${cell(`<strong>${esc(label)}</strong>`, "width:36%")}${cell(value, `background-color:${PALE}`)}</tr>`;
  const band = (text: string, colour = RED) => `<tr><td colspan="2" style="border:0.75pt solid #000000;padding:3pt 4pt;background-color:${colour}"><span style="color:#ffffff"><strong>${esc(text)}</strong></span></td></tr>`;
  const na = input.form.domestic ? "Not applicable" : "";
  const page3 = [
    `<h2>${esc(c.enrolmentTitle)}</h2>`,
    `<table style="width:100%;border:0.75pt solid #000000">`,
    band("Personal Details"),
    row("Family Name", esc(d.familyName)), row("Given Name/s", esc(d.givenNames)),
    row("Date of Birth", `${esc(auDate(d.dob))}&nbsp;&nbsp;&nbsp;&nbsp;Gender: ${esc(d.gender)}`), row("Student ID", esc(d.studentId)),
    row("Passport Number", esc(d.passportNumber || na)), row("Visa Number", esc(d.visaNumber || na)), row("Visa Expiry Date", esc(auDate(d.visaExpiry) || na)),
    row("Residential Address", esc(d.address)), row("Phone", esc(d.mobile)), row("Email", esc(d.email)), row("USI Number", esc(d.usi)),
    ...(input.form.domestic ? [] : [row("Health insurance (OSHC)", esc(oshcSummary(input.oshc)))]),
    band("Emergency Contact Details"),
    row("Name", esc(d.emergencyName)), row("Address", esc(d.emergencyAddress)), row("Telephone Number", esc(d.emergencyPhone)), row("Relationship to you", esc(d.emergencyRelationship)),
    `<tr><td colspan="2" style="border:0.75pt solid #000000;padding:4pt"><span style="color:${RED}"><strong>${esc(c.enrolmentDeclaration)}</strong></span></td></tr>`,
    row("Signature", `${sigImg}&nbsp;&nbsp;&nbsp;&nbsp;<strong>Date:</strong> ${date}`),
    band("OFFICE USE ONLY"),
    row("Updated in SMS by", `${esc(office?.smsBy ?? "")}&nbsp;&nbsp;&nbsp;&nbsp;<strong>Date:</strong> ${esc(auDate(office?.smsOn))}`),
    row("Updated in PRISMS by", `${esc(office?.prismsBy ?? "")}&nbsp;&nbsp;&nbsp;&nbsp;<strong>Date:</strong> ${esc(auDate(office?.prismsOn))}`),
    ...(office?.inPerson ? [row("Completed in person", esc(inPersonLine(office.inPerson)))] : []),
    `</table>`,
  ].join("");
  const consented = input.media.publications || input.media.events;
  // PDF-CHECKBOXES: the Yes / No choice as two boxes, the chosen one ticked (drawn as lines by the document engine)
  const box = (on: boolean) => `${on ? TICKED : EMPTY} Yes, I consent&nbsp;&nbsp;&nbsp;${on ? EMPTY : TICKED} No`;
  const page4 = [
    `<h3 style="text-align:center">${esc(c.mediaFormTitle)}</h3>`,
    p(`<strong><u>${esc(c.cctvTitle)}</u></strong>`, "text-align:center"),
    p(esc(c.cctvIntro)), ...c.cctvPoints.map((x) => p(`• ${esc(x)}`)), p(esc(c.cctvStatement)),
    p(`<strong>Student Name:</strong> ${esc(d.fullName)}`), p(`<strong>Student Signature:</strong> ${sigImg}`), p(`<strong>Date:</strong> ${date}`),
    p(`<strong><u>${esc(c.consentTitle)}</u></strong>`, "text-align:center"),
    p(esc(c.consentIntro)),
    p(`I ${consented ? `<u>${esc(d.fullName)}</u>` : "______________________"}<br>${small("<strong>Name of person giving consent</strong>")}`),
    ...c.consentChoices.map((x) => p(`<strong>${box(input.media[x.key])}</strong>: ${esc(x.label)}`)),
    p(esc(c.consentWithdrawal)),
    p(`${consented ? esc(d.fullName) : "______________________"}<br>${small("<strong>Name of person giving consent</strong>")}`),
    p(`${consented ? sigImg : "______________________"}<br>${small("<strong>Signature of person giving consent</strong>")}`),
    p(`<strong>Date:</strong> ${consented ? date : ""}`),
  ].join("");
  return [page1, page2, page3, page4];
}

/** The signed form as one PDF: each page through the letter engine (letterhead header, optional footer), merged, footer label and page numbers stamped. */
export async function buildInductionPdf(input: InductionPdfInput): Promise<Uint8Array> {
  const [{ buildLetterPdf, loadLetterRegistry }, { PDFDocument, StandardFonts, rgb }] = await Promise.all([import("@/lib/offerLetters"), import("pdf-lib")]);
  const registry = inductionRegistry(await loadLetterRegistry(), input.form.letterValues);
  const t = input.form.template;
  const parts: Uint8Array[] = [];
  for (const body of inductionPages(input)) {
    const result = await buildLetterPdf({ template: { title: "Student induction", headerHtml: t.headerHtml, bodyHtml: body, footerHtml: t.footerHtml }, registry, values: input.form.letterValues });
    if (result.unsupported) throw new Error(`The form has characters the PDF cannot print: ${result.unsupported}`);
    parts.push(result.bytes);
  }
  const out = await PDFDocument.create();
  out.setTitle(`Student induction ${input.form.details.fullName}`.slice(0, 200));
  out.setProducer(brandText("Skyline ERP"));
  for (const bytes of parts) {
    const src = await PDFDocument.load(bytes);
    for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  }
  const font = await out.embedFont(StandardFonts.Helvetica);
  const pages = out.getPages();
  const winAnsi = (s: string) => s.replace(/[^\x20-\x7e]/g, "");
  const label = winAnsi(t.content.footerLabel || "INDUCTION");
  pages.forEach((page, i) => {
    const { width } = page.getSize();
    const grey = rgb(0.42, 0.45, 0.5);
    page.drawLine({ start: { x: 42.52, y: 26 }, end: { x: width - 42.52, y: 26 }, thickness: 0.5, color: rgb(0.8, 0.82, 0.85) });
    page.drawText(label, { x: 42.52, y: 15, size: 7.5, font, color: grey });
    const num = `PAGE ${i + 1} OF ${pages.length}`;
    page.drawText(num, { x: width - 42.52 - font.widthOfTextAtSize(num, 7.5), y: 15, size: 7.5, font, color: grey });
  });
  return out.save({ useObjectStreams: true });
}

/** The letter variables the form prints: the registry (staff only: a student reads an empty one), plus the institute values the form
 *  carries and the page numbers, so the student's own copy prints the letterhead the same as staff's. */
export const inductionRegistry = (registry: readonly LetterVariable[], values: Record<string, LetterValue>): LetterVariable[] => {
  const known = new Set(registry.map((v) => v.key));
  const extra = [...Object.keys(values), "page.number", "page.total"].filter((key) => !known.has(key)).map((key): LetterVariable => ({
    key, group: key.startsWith("page.") ? "Page" : "Institute", label: key, description: "", sourceKind: "institute", source: "",
    // rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the letter variable formats; no configurable value.
    format: key === "institute.logo" ? "image" : "text", inputType: "text", required: false, editableSource: false, aliases: [], sample: "" }));
  return [...registry, ...extra];
};

/** Initials as the database makes them (first letter of each name), for the template preview. */
export const initialsOf = (name: string) => (name.replace(/[^\p{L}\s]/gu, "").trim().split(/\s+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 6) || "X");

/** Sample details for the template preview. */
export const SAMPLE_DETAILS: InductionDetails = {
  fullName: "Sample Student", givenNames: "Sample", familyName: "Student", studentId: "SK00000000", email: "student@example.test", mobile: "0400 000 000",
  course: "CPC30620 Certificate III in Painting and Decorating", dob: "2000-01-01", gender: "Female", passportNumber: "N1234567", visaNumber: "0123456789012",
  visaExpiry: "2028-12-31", address: "Level 8, 310 King Street, Melbourne VIC 3000", usi: "ABCDE12345",
  emergencyName: "Sample Parent", emergencyAddress: "", emergencyPhone: "+61 400 000 001", emergencyRelationship: "Parent",
};
